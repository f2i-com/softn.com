//! Hardened `.softn` ZIP archive reader and builder.
//!
//! Defends against untrusted bundle attacks:
//! - Zip bombs (enforces input size, entry count, per-file size, total unpacked size, and
//!   actual decompressed byte ceiling during streaming/bounded inflate)
//! - CRC-32 verification on every entry so truncated or forged sizes cannot slip past
//! - Rejects ZIP64, multi-disk archives, EOCD entry-count mismatches, and polyglot multi-EOCD files
//! - Cross-checks Local File Header metadata against Central Directory metadata
//! - Supports Info-ZIP Unicode Path Extra Field (`0x7075`) with header-name CRC validation
//! - Rejects path traversal, NUL bytes, drive letters, and JS prototype-polluting segments
//! - Computes canonical `sha256:<64-hex>` bundle identity

use crc32fast::Hasher as Crc32Hasher;
use miniz_oxide::deflate::compress_to_vec;
use miniz_oxide::inflate::decompress_to_vec_with_limit;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

pub const MAX_ZIP_INPUT_BYTES: usize = 200 * 1024 * 1024;
pub const MAX_ZIP_ENTRIES: usize = 10_000;
pub const MAX_ZIP_FILE_BYTES: usize = 50 * 1024 * 1024;
pub const MAX_ZIP_TOTAL_BYTES: usize = 500 * 1024 * 1024;

const EOCD_SIG: u32 = 0x0605_4b50;
const EOCD64_LOCATOR_SIG: u32 = 0x0706_4b50;
const CEN_SIG: u32 = 0x0201_4b50;
const LFH_SIG: u32 = 0x0403_4b50;

const METHOD_STORED: u16 = 0;
const METHOD_DEFLATE: u16 = 8;

const UNSAFE_SEGMENTS: &[&str] = &["__proto__", "constructor", "prototype"];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipEntryMeta {
    pub name: String,
    pub crc32: u32,
    pub method: u16,
    pub compressed_size: usize,
    pub uncompressed_size: usize,
    pub data_offset: usize,
}

#[derive(Debug, Clone)]
pub struct ValidatedZip {
    pub sha256_id: String,
    pub entries: BTreeMap<String, Vec<u8>>,
    pub total_uncompressed_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ZipInspection {
    pub sha256_id: String,
    pub entry_count: usize,
    pub compressed_bytes: usize,
    pub total_uncompressed_bytes: usize,
    pub entries: Vec<ZipEntryMeta>,
}

fn read_u16_le(data: &[u8], off: usize) -> Option<u16> {
    let slice = data.get(off..off + 2)?;
    Some(u16::from_le_bytes([slice[0], slice[1]]))
}

fn read_u32_le(data: &[u8], off: usize) -> Option<u32> {
    let slice = data.get(off..off + 4)?;
    Some(u32::from_le_bytes([slice[0], slice[1], slice[2], slice[3]]))
}

pub fn sha256_hex(data: &[u8]) -> String {
    let digest = Sha256::digest(data);
    let mut out = String::with_capacity(64);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(&mut out, "{b:02x}");
    }
    out
}

pub fn crc32_bytes(data: &[u8]) -> u32 {
    let mut h = Crc32Hasher::new();
    h.update(data);
    h.finalize()
}

/// Normalize and strictly validate an archive entry path. Returns `None` for directories,
/// `Err` for hostile paths (traversal, NUL, drive letters, prototype-polluting segments).
pub fn validate_entry_path(raw: &str) -> Result<Option<String>, String> {
    if raw.contains('\0') {
        return Err("Archive entry path contains NUL byte".into());
    }
    let normalized = raw.replace('\\', "/");
    if normalized.ends_with('/') {
        return Ok(None);
    }
    if normalized.starts_with('/') {
        return Err(format!("Absolute archive path rejected: {raw}"));
    }
    // Reject Windows drive letter prefixes (`C:...`).
    if normalized.len() >= 2 && normalized.as_bytes()[0].is_ascii_alphabetic() && normalized.as_bytes()[1] == b':' {
        return Err(format!("Drive-prefixed archive path rejected: {raw}"));
    }
    let mut parts = Vec::new();
    for seg in normalized.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        if seg == ".." {
            return Err(format!("Path traversal rejected in archive: {raw}"));
        }
        if UNSAFE_SEGMENTS.contains(&seg) {
            return Err(format!("Reserved JS property segment rejected: {raw}"));
        }
        parts.push(seg);
    }
    if parts.is_empty() {
        return Ok(None);
    }
    Ok(Some(parts.join("/")))
}

fn unicode_path_extra(extra: &[u8], header_name: &[u8]) -> Option<String> {
    let mut at = 0usize;
    while at.checked_add(4).is_some_and(|e| e <= extra.len()) {
        let id = read_u16_le(extra, at)?;
        let len = read_u16_le(extra, at + 2)? as usize;
        let next = at.checked_add(4).and_then(|v| v.checked_add(len))?;
        if next > extra.len() {
            return None;
        }
        if id == 0x7075 && len >= 5 {
            let version = extra[at + 4];
            let expected_crc = read_u32_le(extra, at + 5)?;
            if version == 1 && expected_crc == crc32_bytes(header_name) {
                if let Ok(s) = std::str::from_utf8(&extra[at + 9..next]) {
                    return Some(s.replace('\\', "/"));
                }
            }
        }
        at = next;
    }
    None
}

/// Validate the Central Directory and return metadata for all file entries without inflating payloads.
pub fn inspect_zip(data: &[u8]) -> Result<ZipInspection, String> {
    if data.len() > MAX_ZIP_INPUT_BYTES {
        return Err(format!(
            "Archive exceeds maximum size ({} > {} bytes)",
            data.len(),
            MAX_ZIP_INPUT_BYTES
        ));
    }
    if data.len() < 22 {
        return Err("Invalid ZIP: shorter than minimum EOCD record".into());
    }

    let min_eocd = data.len().saturating_sub(22 + 0xffff);
    let mut eocd_offset: Option<usize> = None;

    for i in (min_eocd..=data.len() - 22).rev() {
        if read_u32_le(data, i) != Some(EOCD_SIG) {
            continue;
        }
        let entries_disk = read_u16_le(data, i + 8).unwrap_or(0);
        let entries_total = read_u16_le(data, i + 10).unwrap_or(0);
        let cd_size = read_u32_le(data, i + 12).unwrap_or(0) as usize;
        let cd_offset = read_u32_le(data, i + 16).unwrap_or(0) as usize;
        let comment_len = read_u16_le(data, i + 20).unwrap_or(0) as usize;
        if i.checked_add(22)
            .and_then(|v| v.checked_add(comment_len))
            .is_none_or(|end| end > data.len())
        {
            continue;
        }
        let comment_at_eof = i + 22 + comment_len == data.len();
        let has_zip64_loc = i >= 20 && read_u32_le(data, i - 20) == Some(EOCD64_LOCATOR_SIG);
        if has_zip64_loc
            || (comment_at_eof
                && (entries_disk == 0xffff
                    || entries_total == 0xffff
                    || cd_size == 0xffff_ffff
                    || cd_offset == 0xffff_ffff))
        {
            return Err("ZIP64 bundles are not supported".into());
        }
        if cd_offset.checked_add(cd_size).is_none_or(|end| end > i) {
            continue;
        }
        if eocd_offset.is_none() {
            eocd_offset = Some(i);
            continue;
        }
        // Reject polyglot ZIPs containing a second EOCD pointing to a valid Central Directory.
        if entries_total > 0
            && cd_offset.checked_add(4).is_some_and(|end| end <= i)
            && read_u32_le(data, cd_offset) == Some(CEN_SIG)
        {
            return Err("Corrupt ZIP: multiple EOCD records reference central directories".into());
        }
    }

    let eocd = eocd_offset.ok_or_else(|| "Invalid ZIP: missing end-of-central-directory".to_string())?;
    if eocd >= 20 && read_u32_le(data, eocd - 20) == Some(EOCD64_LOCATOR_SIG) {
        return Err("ZIP64 bundles are not supported".into());
    }
    let disk_no = read_u16_le(data, eocd + 4).unwrap_or(1);
    let cd_disk = read_u16_le(data, eocd + 6).unwrap_or(1);
    if disk_no != 0 || cd_disk != 0 {
        return Err("Multi-disk ZIP bundles are not supported".into());
    }
    let entries_disk = read_u16_le(data, eocd + 8).unwrap_or(0) as usize;
    let entries_total = read_u16_le(data, eocd + 10).unwrap_or(0) as usize;
    if entries_disk != entries_total {
        return Err("Corrupt ZIP: EOCD entry counts disagree".into());
    }
    if entries_total > MAX_ZIP_ENTRIES {
        return Err(format!("ZIP exceeds maximum entry count ({entries_total} > {MAX_ZIP_ENTRIES})"));
    }

    let cd_size = read_u32_le(data, eocd + 12).unwrap_or(0) as usize;
    let cd_offset = read_u32_le(data, eocd + 16).unwrap_or(0) as usize;
    let cd_end = cd_offset
        .checked_add(cd_size)
        .filter(|&end| end <= eocd)
        .ok_or_else(|| "Corrupt ZIP: central directory out of bounds".to_string())?;

    let mut cursor = cd_offset;
    let mut metas = Vec::with_capacity(entries_total);
    let mut seen_names = std::collections::BTreeSet::new();
    let mut total_uncompressed: usize = 0;

    for _ in 0..entries_total {
        let name_start = cursor
            .checked_add(46)
            .filter(|&end| end <= cd_end)
            .ok_or_else(|| "Corrupt ZIP: invalid central directory header".to_string())?;
        if read_u32_le(data, cursor) != Some(CEN_SIG) {
            return Err("Corrupt ZIP: invalid central directory header".into());
        }
        let flags = read_u16_le(data, cursor + 8).unwrap_or(0);
        if (flags & 0x0001) != 0 {
            return Err("Encrypted ZIP entries are not supported".into());
        }
        let method = read_u16_le(data, cursor + 10).unwrap_or(u16::MAX);
        if method != METHOD_STORED && method != METHOD_DEFLATE {
            return Err(format!("Unsupported ZIP compression method: {method}"));
        }
        let crc32 = read_u32_le(data, cursor + 16).unwrap_or(0);
        let comp_size = read_u32_le(data, cursor + 20).unwrap_or(0) as usize;
        let uncomp_size = read_u32_le(data, cursor + 24).unwrap_or(0) as usize;
        let name_len = read_u16_le(data, cursor + 28).unwrap_or(0) as usize;
        let extra_len = read_u16_le(data, cursor + 30).unwrap_or(0) as usize;
        let comment_len = read_u16_le(data, cursor + 32).unwrap_or(0) as usize;
        let lfh_offset = read_u32_le(data, cursor + 42).unwrap_or(0) as usize;

        let extra_start = name_start
            .checked_add(name_len)
            .ok_or_else(|| "Corrupt ZIP: central directory entry truncated".to_string())?;
        let extra_end = extra_start
            .checked_add(extra_len)
            .ok_or_else(|| "Corrupt ZIP: central directory entry truncated".to_string())?;
        let next_cursor = extra_end
            .checked_add(comment_len)
            .filter(|&end| end <= cd_end)
            .ok_or_else(|| "Corrupt ZIP: central directory entry truncated".to_string())?;

        let raw_name_bytes = &data[name_start..extra_start];
        let extra_bytes = &data[extra_start..extra_end];
        let raw_name = unicode_path_extra(extra_bytes, raw_name_bytes)
            .unwrap_or_else(|| String::from_utf8_lossy(raw_name_bytes).into_owned());

        cursor = next_cursor;

        let Some(clean_name) = validate_entry_path(&raw_name)? else {
            continue;
        };
        if !seen_names.insert(clean_name.clone()) {
            return Err(format!("Duplicate archive entry rejected: {clean_name}"));
        }
        if uncomp_size > MAX_ZIP_FILE_BYTES {
            return Err(format!(
                "Entry '{clean_name}' exceeds per-file limit ({uncomp_size} > {MAX_ZIP_FILE_BYTES})"
            ));
        }
        total_uncompressed = total_uncompressed
            .checked_add(uncomp_size)
            .filter(|&t| t <= MAX_ZIP_TOTAL_BYTES)
            .ok_or_else(|| "Archive exceeds total uncompressed size limit".to_string())?;

        // Validate Local File Header and locate payload offset (checked_add prevents 32-bit wasm32 wraparound).
        if lfh_offset.checked_add(30).is_none_or(|end| end > cd_offset)
            || read_u32_le(data, lfh_offset) != Some(LFH_SIG)
        {
            return Err(format!("Corrupt ZIP: invalid local header for '{clean_name}'"));
        }
        let lfh_flags = read_u16_le(data, lfh_offset + 6).unwrap_or(0);
        let lfh_method = read_u16_le(data, lfh_offset + 8).unwrap_or(u16::MAX);
        if lfh_method != method {
            return Err(format!("Corrupt ZIP: method mismatch for '{clean_name}'"));
        }
        if (lfh_flags & 0x0008) == 0 {
            let lfh_crc = read_u32_le(data, lfh_offset + 14).unwrap_or(0);
            let lfh_comp = read_u32_le(data, lfh_offset + 18).unwrap_or(0) as usize;
            let lfh_uncomp = read_u32_le(data, lfh_offset + 22).unwrap_or(0) as usize;
            if lfh_crc != crc32 || lfh_comp != comp_size || lfh_uncomp != uncomp_size {
                return Err(format!(
                    "Corrupt ZIP: local header metadata disagrees with central directory for '{clean_name}'"
                ));
            }
        }
        let lfh_name_len = read_u16_le(data, lfh_offset + 26).unwrap_or(0) as usize;
        let lfh_extra_len = read_u16_le(data, lfh_offset + 28).unwrap_or(0) as usize;
        let data_offset = lfh_offset
            .checked_add(30)
            .and_then(|v| v.checked_add(lfh_name_len))
            .and_then(|v| v.checked_add(lfh_extra_len))
            .ok_or_else(|| "Corrupt ZIP: local header overflow".to_string())?;
        if data_offset.checked_add(comp_size).is_none_or(|end| end > cd_offset) {
            return Err(format!("Corrupt ZIP: payload out of bounds for '{clean_name}'"));
        }

        metas.push(ZipEntryMeta {
            name: clean_name,
            crc32,
            method,
            compressed_size: comp_size,
            uncompressed_size: uncomp_size,
            data_offset,
        });
    }

    Ok(ZipInspection {
        sha256_id: format!("sha256:{}", sha256_hex(data)),
        entry_count: metas.len(),
        compressed_bytes: data.len(),
        total_uncompressed_bytes: total_uncompressed,
        entries: metas,
    })
}

/// Extract and strictly verify all entries of a `.softn` ZIP archive.
pub fn extract_zip(data: &[u8]) -> Result<ValidatedZip, String> {
    let inspection = inspect_zip(data)?;
    let mut entries = BTreeMap::new();
    let mut actual_total = 0usize;

    for meta in &inspection.entries {
        let payload = &data[meta.data_offset..meta.data_offset + meta.compressed_size];
        let inflated = match meta.method {
            METHOD_STORED => {
                if payload.len() != meta.uncompressed_size {
                    return Err(format!(
                        "Stored entry '{}' length mismatch ({} != {})",
                        meta.name,
                        payload.len(),
                        meta.uncompressed_size
                    ));
                }
                payload.to_vec()
            }
            METHOD_DEFLATE => {
                // Bounded decompression stops zip bombs before exceeding declared size + 1 byte.
                let out = decompress_to_vec_with_limit(payload, meta.uncompressed_size)
                    .map_err(|e| format!("Failed to inflate '{}': {e:?}", meta.name))?;
                if out.len() != meta.uncompressed_size {
                    return Err(format!(
                        "Deflate entry '{}' size mismatch ({} != declared {})",
                        meta.name,
                        out.len(),
                        meta.uncompressed_size
                    ));
                }
                out
            }
            m => return Err(format!("Unsupported compression method {m}")),
        };

        let actual_crc = crc32_bytes(&inflated);
        if actual_crc != meta.crc32 {
            return Err(format!(
                "CRC-32 mismatch for '{}' (expected {:08x}, got {:08x})",
                meta.name, meta.crc32, actual_crc
            ));
        }

        actual_total = actual_total
            .checked_add(inflated.len())
            .filter(|&t| t <= MAX_ZIP_TOTAL_BYTES)
            .ok_or_else(|| "Archive exceeds total uncompressed size limit".to_string())?;

        entries.insert(meta.name.clone(), inflated);
    }

    Ok(ValidatedZip {
        sha256_id: inspection.sha256_id,
        entries,
        total_uncompressed_bytes: actual_total,
    })
}

/// Create a deterministic, standards-compliant deflated `.softn` ZIP archive from path->bytes pairs.
pub fn create_zip(files: &BTreeMap<String, Vec<u8>>) -> Result<Vec<u8>, String> {
    if files.len() > MAX_ZIP_ENTRIES {
        return Err("Too many files for ZIP archive".into());
    }
    let mut out = Vec::new();
    let mut central = Vec::new();
    let mut count: u16 = 0;
    let mut seen = std::collections::BTreeSet::new();
    let mut total_uncompressed: usize = 0;

    for (raw_name, content) in files {
        let Some(name) = validate_entry_path(raw_name)? else {
            continue;
        };
        if !seen.insert(name.clone()) {
            return Err(format!("Duplicate normalized archive entry rejected: {name}"));
        }
        if content.len() > MAX_ZIP_FILE_BYTES {
            return Err(format!("Entry '{name}' exceeds maximum file size"));
        }
        total_uncompressed = total_uncompressed
            .checked_add(content.len())
            .filter(|&t| t <= MAX_ZIP_TOTAL_BYTES)
            .ok_or_else(|| "Archive exceeds total uncompressed size limit".to_string())?;
        let name_bytes = name.as_bytes();
        let name_len_u16 = u16::try_from(name_bytes.len())
            .map_err(|_| format!("Entry path too long for ZIP header: '{name}'"))?;
        let crc = crc32_bytes(content);
        let compressed = compress_to_vec(content, 6);
        let (method, payload): (u16, &[u8]) = if compressed.len() < content.len() {
            (METHOD_DEFLATE, &compressed)
        } else {
            (METHOD_STORED, content)
        };

        let lfh_offset = u32::try_from(out.len())
            .map_err(|_| "Archive exceeds 32-bit ZIP offset limit".to_string())?;
        let payload_len_u32 = u32::try_from(payload.len())
            .map_err(|_| "Archive entry exceeds 32-bit ZIP size limit".to_string())?;
        let content_len_u32 = u32::try_from(content.len())
            .map_err(|_| "Archive entry exceeds 32-bit ZIP size limit".to_string())?;
        // Local File Header
        out.extend_from_slice(&LFH_SIG.to_le_bytes());
        out.extend_from_slice(&20u16.to_le_bytes()); // version needed
        out.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        out.extend_from_slice(&method.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // mod time
        out.extend_from_slice(&0u16.to_le_bytes()); // mod date
        out.extend_from_slice(&crc.to_le_bytes());
        out.extend_from_slice(&payload_len_u32.to_le_bytes());
        out.extend_from_slice(&content_len_u32.to_le_bytes());
        out.extend_from_slice(&name_len_u16.to_le_bytes());
        out.extend_from_slice(&0u16.to_le_bytes()); // extra len
        out.extend_from_slice(name_bytes);
        out.extend_from_slice(payload);

        // Central Directory Header
        central.extend_from_slice(&CEN_SIG.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes()); // version made by
        central.extend_from_slice(&20u16.to_le_bytes()); // version needed
        central.extend_from_slice(&0x0800u16.to_le_bytes()); // UTF-8 flag
        central.extend_from_slice(&method.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes());
        central.extend_from_slice(&crc.to_le_bytes());
        central.extend_from_slice(&payload_len_u32.to_le_bytes());
        central.extend_from_slice(&content_len_u32.to_le_bytes());
        central.extend_from_slice(&name_len_u16.to_le_bytes());
        central.extend_from_slice(&0u16.to_le_bytes()); // extra len
        central.extend_from_slice(&0u16.to_le_bytes()); // comment len
        central.extend_from_slice(&0u16.to_le_bytes()); // disk start
        central.extend_from_slice(&0u16.to_le_bytes()); // internal attrs
        central.extend_from_slice(&0u32.to_le_bytes()); // external attrs
        central.extend_from_slice(&lfh_offset.to_le_bytes());
        central.extend_from_slice(name_bytes);

        count = count
            .checked_add(1)
            .ok_or_else(|| "ZIP entry count overflow".to_string())?;
    }

    let cd_offset = u32::try_from(out.len())
        .map_err(|_| "Archive exceeds 32-bit ZIP offset limit".to_string())?;
    let cd_size = u32::try_from(central.len())
        .map_err(|_| "Central directory exceeds 32-bit ZIP limit".to_string())?;
    out.extend_from_slice(&central);

    // End of Central Directory Record
    out.extend_from_slice(&EOCD_SIG.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // disk number
    out.extend_from_slice(&0u16.to_le_bytes()); // cd disk
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&count.to_le_bytes());
    out.extend_from_slice(&cd_size.to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes()); // comment len

    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrips_zip_and_verifies_crc() {
        let mut files = BTreeMap::new();
        files.insert("index.html".into(), b"<h1>Hello SoftN</h1>".to_vec());
        files.insert("assets/app.js".into(), b"console.log('hi');".to_vec());
        let bytes = create_zip(&files).unwrap();
        let extracted = extract_zip(&bytes).unwrap();
        assert!(extracted.sha256_id.starts_with("sha256:"));
        assert_eq!(extracted.entries["index.html"], b"<h1>Hello SoftN</h1>");
        assert_eq!(extracted.entries["assets/app.js"], b"console.log('hi');");

        // Flip a payload byte and confirm CRC fails
        let mut corrupted = bytes.clone();
        corrupted[45] ^= 0xff;
        assert!(extract_zip(&corrupted).is_err());
    }

    #[test]
    fn rejects_path_traversal_and_prototype_pollution() {
        assert!(validate_entry_path("../etc/passwd").is_err());
        assert!(validate_entry_path("a/__proto__/b.js").is_err());
        assert!(validate_entry_path("/etc/shadow").is_err());
        assert!(validate_entry_path("C:/Windows/win.ini").is_err());
        assert_eq!(validate_entry_path("dist/index.html").unwrap(), Some("dist/index.html".into()));
    }
}
