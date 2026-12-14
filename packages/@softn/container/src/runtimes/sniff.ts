/**
 * Bounded structural binary signature inspection for guest application inputs.
 * Never infers runtime compatibility solely from a filename extension!
 */

import type { ExtensionInputFormat, ExtensionRuntimeId } from './types';

export interface BinarySignatureInspection {
  detected: boolean;
  runtimeId: ExtensionRuntimeId | null;
  format: ExtensionInputFormat | null;
  summary: string;
  encrypted?: boolean;
  warnings: string[];
  optionalModules?: string[];
}

const ASCII_DECODER = new TextDecoder('latin1');

function hasPeClrOrVb6(bytes: Uint8Array): { kind: 'pe-managed' | 'vb6' | 'pe-native' | 'invalid'; detail: string } {
  if (bytes.byteLength < 0x40 || bytes[0] !== 0x4d || bytes[1] !== 0x5a) {
    return { kind: 'invalid', detail: 'Not a DOS/PE executable (missing MZ header).' };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const peOff = dv.getUint32(0x3c, true);
  if (peOff < 0x40 || peOff + 24 > bytes.byteLength) {
    return { kind: 'invalid', detail: 'Truncated or invalid PE header offset.' };
  }
  if (bytes[peOff] !== 0x50 || bytes[peOff + 1] !== 0x45 || bytes[peOff + 2] !== 0x00 || bytes[peOff + 3] !== 0x00) {
    return { kind: 'invalid', detail: 'Missing PE\\0\\0 signature.' };
  }
  const optSize = dv.getUint16(peOff + 20, true);
  const optOff = peOff + 24;
  if (optSize < 0x60 || optOff + optSize > bytes.byteLength) {
    return { kind: 'invalid', detail: 'Truncated PE optional header.' };
  }
  const magic = dv.getUint16(optOff, true);
  // PE32 (0x10b) data directories start at optOff + 96; PE32+ (0x20b) at optOff + 112.
  const ddBase = magic === 0x10b ? optOff + 96 : magic === 0x20b ? optOff + 112 : -1;
  if (ddBase < 0) return { kind: 'invalid', detail: `Unknown PE optional header magic 0x${magic.toString(16)}.` };

  const optEnd = optOff + optSize;
  const numRvaOff = ddBase - 4;
  const numRva = numRvaOff + 4 <= optEnd ? dv.getUint32(numRvaOff, true) : 0;
  // Data directory #14 (index 14) is IMAGE_DIRECTORY_ENTRY_COM_DESCRIPTOR (CLR /.NET metadata)
  if (numRva > 14 && ddBase + 15 * 8 <= optEnd) {
    const clrRva = dv.getUint32(ddBase + 14 * 8, true);
    const clrSize = dv.getUint32(ddBase + 14 * 8 + 4, true);
    if (clrRva > 0 && clrSize >= 0x48) {
      return { kind: 'pe-managed', detail: `Managed .NET PE (${magic === 0x20b ? 'PE32+' : 'PE32'}) with CLR COM descriptor.` };
    }
  }

  // Bounded scan (first 512 KB) for Classic VB6 MSVBVM60.DLL import / VB5! signature
  const scanLen = Math.min(bytes.byteLength, 512 * 1024);
  const sample = ASCII_DECODER.decode(bytes.subarray(0, scanLen));
  if (/MSVBVM60\.DLL/i.test(sample) || sample.includes('VB5!')) {
    return { kind: 'vb6', detail: 'Classic Visual Basic 6 executable (MSVBVM60 / VB5! signature detected).' };
  }

  return { kind: 'pe-native', detail: 'Native Windows PE executable with no CLR header or VB6 runtime marker.' };
}

const CPU_TYPE_ARM64 = 0x0100000c;
const CPU_TYPE_ARM64_32 = 0x0200000c;

function inspectMachOSlice(
  bytes: Uint8Array,
  sliceOff: number,
  sliceLen: number
): { valid: boolean; arm64: boolean; encrypted: boolean; unverified?: boolean } {
  if (sliceLen < 28 || sliceOff < 0 || sliceOff + sliceLen > bytes.byteLength) {
    return { valid: false, arm64: false, encrypted: true, unverified: true };
  }
  const dv = new DataView(bytes.buffer, bytes.byteOffset + sliceOff, sliceLen);
  const magic = dv.getUint32(0, false);
  const is64 = magic === 0xcffaedfe || magic === 0xfeedfacf;
  const is32 = magic === 0xcefaedfe || magic === 0xfeedface;
  if (!is64 && !is32) {
    return { valid: false, arm64: false, encrypted: false };
  }
  const headerSize = is64 ? 32 : 28;
  if (sliceLen < headerSize) {
    return { valid: false, arm64: false, encrypted: true, unverified: true };
  }
  const littleEndian = magic === 0xcffaedfe || magic === 0xcefaedfe;
  const cputype = dv.getUint32(4, littleEndian);
  const arm64 = cputype === CPU_TYPE_ARM64 || cputype === CPU_TYPE_ARM64_32;
  const rawNcmds = dv.getUint32(16, littleEndian);
  if (rawNcmds > 512) {
    // Fail closed if load-command count exceeds our bounded inspection cap.
    return { valid: true, arm64, encrypted: true, unverified: true };
  }
  let off = headerSize;
  for (let i = 0; i < rawNcmds; i += 1) {
    if (off + 8 > sliceLen) {
      // Truncated load command table: fail closed so encrypted headers cannot hide past truncation.
      return { valid: true, arm64, encrypted: true, unverified: true };
    }
    const cmd = dv.getUint32(off, littleEndian);
    const cmdsize = dv.getUint32(off + 4, littleEndian);
    if (cmdsize < 8 || off + cmdsize > sliceLen) {
      return { valid: true, arm64, encrypted: true, unverified: true };
    }
    // LC_ENCRYPTION_INFO (0x21) or LC_ENCRYPTION_INFO_64 (0x2C): cryptid at offset 16
    if ((cmd === 0x21 || cmd === 0x2c) && cmdsize >= 20) {
      const cryptid = dv.getUint32(off + 16, littleEndian);
      if (cryptid !== 0) return { valid: true, arm64, encrypted: true };
    }
    off += cmdsize;
  }
  return { valid: true, arm64, encrypted: false };
}

function inspectFatMachO(bytes: Uint8Array): { hasArm64: boolean; encrypted: boolean; unverified?: boolean } {
  if (bytes.byteLength < 8) return { hasArm64: false, encrypted: true, unverified: true };
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = dv.getUint32(0, false);
  const is64 = magic === 0xcafebabf || magic === 0xbfbafeca;
  const littleEndian = magic === 0xbebafeca || magic === 0xbfbafeca;
  const nfat = dv.getUint32(4, littleEndian);
  if (nfat < 1 || nfat > 20) return { hasArm64: false, encrypted: false };
  const entrySize = is64 ? 32 : 20;
  if (8 + nfat * entrySize > bytes.byteLength) {
    return { hasArm64: false, encrypted: true, unverified: true };
  }
  let hasArm64 = false;
  for (let i = 0; i < nfat; i += 1) {
    const base = 8 + i * entrySize;
    const cputype = dv.getUint32(base, littleEndian);
    const sliceOff = is64
      ? Number(dv.getBigUint64(base + 8, littleEndian))
      : dv.getUint32(base + 8, littleEndian);
    const sliceSize = is64
      ? Number(dv.getBigUint64(base + 16, littleEndian))
      : dv.getUint32(base + 12, littleEndian);
    if (cputype === CPU_TYPE_ARM64 || cputype === CPU_TYPE_ARM64_32) {
      hasArm64 = true;
      const slice = inspectMachOSlice(bytes, sliceOff, sliceSize);
      if (!slice.valid || slice.encrypted) {
        return { hasArm64: true, encrypted: true, unverified: slice.unverified ?? !slice.valid };
      }
    }
  }
  return { hasArm64, encrypted: false };
}

interface ZipArchiveHints {
  hasAndroidManifest: boolean;
  hasDex: boolean;
  hasPayloadApp: boolean;
  hasMetaInf: boolean;
  hasSoftnManifestOrIndex: boolean;
  hasAccessExport: boolean;
  hasExcelWorkbookXml: boolean;
  hasExcelWorkbookBin: boolean;
  hasExcelVba: boolean;
  hasVbaProjectJson: boolean;
  hasPbip: boolean;
  hasPbixLayout: boolean;
}

function inspectZipArchiveHints(bytes: Uint8Array): ZipArchiveHints {
  const hints: ZipArchiveHints = {
    hasAndroidManifest: false,
    hasDex: false,
    hasPayloadApp: false,
    hasMetaInf: false,
    hasSoftnManifestOrIndex: false,
    hasAccessExport: false,
    hasExcelWorkbookXml: false,
    hasExcelWorkbookBin: false,
    hasExcelVba: false,
    hasVbaProjectJson: false,
    hasPbip: false,
    hasPbixLayout: false,
  };
  const checkName = (name: string): void => {
    const low = name.toLowerCase();
    if (name === 'AndroidManifest.xml') hints.hasAndroidManifest = true;
    else if (name === 'classes.dex' || /^classes\d+\.dex$/.test(name)) hints.hasDex = true;
    else if (/^Payload\/[^/\r\n]+\.app\//.test(name)) hints.hasPayloadApp = true;
    else if (name === 'META-INF/MANIFEST.MF') hints.hasMetaInf = true;
    if (low === 'manifest.json' || low === 'index.html' || low === 'app.html') {
      hints.hasSoftnManifestOrIndex = true;
    }
    if (low === 'access-export.json' || low.endsWith('/access-export.json')) {
      hints.hasAccessExport = true;
    }
    if (low === 'xl/workbook.xml') hints.hasExcelWorkbookXml = true;
    if (low === 'xl/workbook.bin') hints.hasExcelWorkbookBin = true;
    if (low === 'xl/vbaproject.bin') hints.hasExcelVba = true;
    if (low === 'vba-project.json' || low.endsWith('/vba-project.json')) {
      hints.hasVbaProjectJson = true;
    }
    if (
      low.endsWith('.pbip') ||
      low === 'definition.pbir' ||
      low.endsWith('/definition.pbir') ||
      low === 'definition.pbism' ||
      low.endsWith('/definition.pbism') ||
      low === 'model.tmdl' ||
      low.endsWith('/model.tmdl') ||
      low === 'database.tmdl' ||
      low.endsWith('/database.tmdl')
    ) {
      hints.hasPbip = true;
    }
    if (low === 'datamodelschema' || low === 'datamodel' || low === 'report/layout') {
      hints.hasPbixLayout = true;
    }
  };
  // Parse ZIP Central Directory entry filenames (never inflates any payload — zero decompression bomb risk!).
  if (bytes.byteLength >= 22) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const minOff = Math.max(0, bytes.byteLength - 65557);
    let eocd = -1;
    for (let i = bytes.byteLength - 22; i >= minOff; i -= 1) {
      if (dv.getUint32(i, true) === 0x06054b50 && i + 22 + dv.getUint16(i + 20, true) === bytes.byteLength) {
        eocd = i;
        break;
      }
    }
    if (eocd >= 0) {
      const total = dv.getUint16(eocd + 10, true);
      const cdSize = dv.getUint32(eocd + 12, true);
      const cdOff = dv.getUint32(eocd + 16, true);
      if (total !== 0xffff && cdOff + cdSize <= eocd) {
        let pos = cdOff;
        const limit = Math.min(total, 8192);
        for (let i = 0; i < limit && pos + 46 <= cdOff + cdSize; i += 1) {
          if (dv.getUint32(pos, true) !== 0x02014b50) break;
          const nameLen = dv.getUint16(pos + 28, true);
          const extraLen = dv.getUint16(pos + 30, true);
          const commentLen = dv.getUint16(pos + 32, true);
          const nameEnd = pos + 46 + nameLen;
          if (nameEnd > cdOff + cdSize) break;
          checkName(ASCII_DECODER.decode(bytes.subarray(pos + 46, nameEnd)));
          pos = nameEnd + extraLen + commentLen;
        }
        return hints;
      }
    }
  }
  // Fallback for truncated/minimal test fixtures lacking a full EOCD: walk local file headers only (PK\x03\x04).
  if (bytes.byteLength >= 30) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let pos = 0;
    for (let i = 0; i < 64 && pos + 30 <= bytes.byteLength; i += 1) {
      if (dv.getUint32(pos, true) !== 0x04034b50) break;
      const nameLen = dv.getUint16(pos + 26, true);
      const extraLen = dv.getUint16(pos + 28, true);
      const compSize = dv.getUint32(pos + 18, true);
      if (pos + 30 + nameLen > bytes.byteLength) break;
      checkName(ASCII_DECODER.decode(bytes.subarray(pos + 30, pos + 30 + nameLen)));
      const next = pos + 30 + nameLen + extraLen + compSize;
      if (next <= pos || next > bytes.byteLength) break;
      pos = next;
    }
  }
  return hints;
}

/**
 * Inspect raw bytes of an imported/guest binary using bounded header/signature checks.
 * Never executes the binary and never inflates untrusted compressed streams.
 */
export function inspectGuestBinaryFormat(rawBytes: Uint8Array, fileName = ''): BinarySignatureInspection {
  const warnings: string[] = [];
  const candidate: unknown = rawBytes;
  const bytes =
    candidate instanceof Uint8Array
      ? candidate
      : ArrayBuffer.isView(candidate) && (candidate as Uint8Array).BYTES_PER_ELEMENT === 1
        ? new Uint8Array(candidate.buffer, candidate.byteOffset, candidate.byteLength)
        : null;
  if (!bytes || bytes.byteLength < 8) {
    return {
      detected: false,
      runtimeId: null,
      format: null,
      summary: 'File is empty or too small to identify binary signature.',
      warnings,
    };
  }

  const b0 = bytes[0];
  const b1 = bytes[1];
  const b2 = bytes[2];
  const b3 = bytes[3];

  // 1. SWF (FWS / CWS / ZWS)
  if ((b0 === 0x46 || b0 === 0x43 || b0 === 0x5a) && b1 === 0x57 && b2 === 0x53) {
    const kind = b0 === 0x46 ? 'uncompressed (FWS)' : b0 === 0x43 ? 'zlib (CWS)' : 'LZMA (ZWS)';
    return {
      detected: true,
      runtimeId: 'zipp-flash',
      format: 'swf',
      summary: `Adobe Flash SWF v${b3} ${kind}.`,
      warnings,
    };
  }

  // 2. ZBC1 standalone bytecode or a ZBC2 compiled movie.
  if (b0 === 0x5a && b1 === 0x42 && b2 === 0x43 && (b3 === 0x31 || b3 === 0x32)) {
    return {
      detected: true,
      runtimeId: 'zipp-flash',
      format: 'zbc',
      summary: b3 === 0x32 ? 'ZIPP ZBC2 compiled Flash movie.' : 'ZIPP ZBC1 portable bytecode container.',
      warnings,
    };
  }

  // 3. Dalvik DEX ("dex\n")
  if (b0 === 0x64 && b1 === 0x65 && b2 === 0x78 && b3 === 0x0a) {
    return {
      detected: true,
      runtimeId: 'zipp-android',
      format: 'dex',
      summary: 'Android Dalvik Executable (DEX) bytecode.',
      warnings,
    };
  }

  // 4. Windows PE (.exe / .dll) — inspect CLR header vs VB6 vs native!
  if (b0 === 0x4d && b1 === 0x5a) {
    const pe = hasPeClrOrVb6(bytes);
    if (pe.kind === 'pe-managed') {
      return { detected: true, runtimeId: 'zipp-dotnet', format: 'pe-managed', summary: pe.detail, warnings };
    }
    if (pe.kind === 'vb6') {
      return {
        detected: true,
        runtimeId: 'zipp-dotnet',
        format: 'vb6',
        summary: pe.detail,
        warnings,
        optionalModules: ['vb6'],
      };
    }
    return {
      detected: false,
      runtimeId: null,
      format: null,
      summary: `Unsupported executable: ${pe.detail}`,
      warnings: ['Native non-CLR / non-VB6 Windows binaries are not supported; no native OS execution fallback exists.'],
    };
  }

  // 5. Mach-O 64-bit (ARM64)
  const u32 = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, false);
  if (u32 === 0xcffaedfe || u32 === 0xfeedfacf) {
    const info = inspectMachOSlice(bytes, 0, bytes.byteLength);
    if (info.encrypted) {
      return {
        detected: false,
        runtimeId: 'zipp-ios',
        format: 'macho-arm64',
        encrypted: true,
        summary: info.unverified
          ? 'Refused: Mach-O load commands are truncated or exceed bounded verification limits.'
          : 'Refused: encrypted Mach-O binary (LC_ENCRYPTION_INFO cryptid != 0).',
        warnings: ['ZIPP-iOS executes only authorised, unencrypted ARM64 binaries and performs no DRM decryption.'],
      };
    }
    if (!info.arm64) {
      return {
        detected: false,
        runtimeId: null,
        format: null,
        summary: 'Unsupported Mach-O architecture (ZIPP-iOS requires ARM64).',
        warnings: ['Non-ARM64 Mach-O binaries (such as x86_64) are not supported by zipp-ios.'],
      };
    }
    return {
      detected: true,
      runtimeId: 'zipp-ios',
      format: 'macho-arm64',
      summary: 'Unencrypted 64-bit ARM64 Mach-O executable (requires experimental zipp-ios opt-in).',
      warnings: ['zipp-ios is experimental and covers only its documented Foundation/UIKit subset.'],
    };
  }

  // 6. Java .class (0xCAFEBABE) vs Universal/FAT Mach-O (0xCAFEBABE / 0xBEBAFECA / 0xCAFEBABF / 0xBFBAFECA)
  if (u32 === 0xcafebabe || u32 === 0xbebafeca || u32 === 0xcafebabf || u32 === 0xbfbafeca) {
    const littleEndian = u32 === 0xbebafeca || u32 === 0xbfbafeca;
    const second = new DataView(bytes.buffer, bytes.byteOffset, 8).getUint32(4, littleEndian);
    if (u32 !== 0xcafebabe || (second >= 1 && second <= 20)) {
      const fat = inspectFatMachO(bytes);
      if (fat.encrypted) {
        return {
          detected: false,
          runtimeId: 'zipp-ios',
          format: 'macho-arm64',
          encrypted: true,
          summary: fat.unverified
            ? 'Refused: FAT Mach-O header or ARM64 slice is truncated or exceeds verification bounds.'
            : 'Refused: FAT Mach-O contains an encrypted ARM64 slice (LC_ENCRYPTION_INFO cryptid != 0).',
          warnings: ['ZIPP-iOS executes only authorised, unencrypted ARM64 binaries and performs no DRM decryption.'],
        };
      }
      if (!fat.hasArm64) {
        return {
          detected: false,
          runtimeId: null,
          format: null,
          summary: 'Unsupported FAT Mach-O binary: no ARM64 slice present.',
          warnings: ['ZIPP-iOS requires an unencrypted ARM64 slice.'],
        };
      }
      return {
        detected: true,
        runtimeId: 'zipp-ios',
        format: 'macho-arm64',
        summary: 'Universal/FAT Mach-O binary with unencrypted ARM64 slice (requires experimental zipp-ios audit & opt-in).',
        warnings: ['zipp-ios is experimental and rejects encrypted App Store slices during Worker audit.'],
      };
    }
    const majorVersion = second & 0xffff;
    if (u32 === 0xcafebabe && majorVersion >= 45) {
      return {
        detected: true,
        runtimeId: 'zipp-android',
        format: 'jar',
        summary: 'JVM .class bytecode file.',
        warnings,
      };
    }
    return {
      detected: false,
      runtimeId: null,
      format: null,
      summary: 'Unrecognized 0xCAFEBABE binary header (neither a supported FAT Mach-O nor a JVM .class file).',
      warnings,
    };
  }

  // 7. Access Jet / ACE binary database (.mdb / .accdb)
  if (bytes.byteLength >= 19 && b0 === 0x00 && b1 === 0x01 && b2 === 0x00 && b3 === 0x00) {
    const dbSig = ASCII_DECODER.decode(bytes.subarray(4, 19));
    if (dbSig === 'Standard Jet DB') {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'mdb',
        summary: 'Microsoft Access Jet database (.mdb) — runs in zipp-office Access submodule.',
        warnings,
        optionalModules: ['access'],
      };
    }
    if (dbSig === 'Standard ACE DB') {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'accdb',
        summary: 'Microsoft Access ACE database (.accdb) — runs in zipp-office Access submodule.',
        warnings,
        optionalModules: ['access'],
      };
    }
  }

  // 8. OLE2 Compound File Binary (D0 CF 11 E0 A1 B1 1A E1): .xls, vbaProject.bin, or encrypted Office container
  if (
    b0 === 0xd0 &&
    b1 === 0xcf &&
    b2 === 0x11 &&
    b3 === 0xe0 &&
    bytes[4] === 0xa1 &&
    bytes[5] === 0xb1 &&
    bytes[6] === 0x1a &&
    bytes[7] === 0xe1
  ) {
    const scan = ASCII_DECODER.decode(bytes.subarray(0, Math.min(bytes.byteLength, 65536)));
    if (scan.includes('E\0n\0c\0r\0y\0p\0t\0e\0d\0P\0a\0c\0k\0a\0g\0e')) {
      return {
        detected: false,
        runtimeId: 'zipp-office',
        format: null,
        encrypted: true,
        summary: 'Refused: encrypted or password-protected Microsoft Office document.',
        warnings: ['ZIPP-Office refuses encrypted or password-locked workbooks, databases, and VBA projects.'],
      };
    }
    const lowName = fileName.toLowerCase();
    const hasWorkbook =
      scan.includes('\0\0W\0o\0r\0k\0b\0o\0o\0k\0\0') || scan.includes('\0\0B\0o\0o\0k\0\0');
    const hasVbaProject = scan.includes('P\0R\0O\0J\0E\0C\0T');
    if (lowName.endsWith('.bin') || lowName.includes('vbaproject') || (hasVbaProject && !hasWorkbook && !lowName.endsWith('.xls'))) {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'vba-project-bin',
        summary: 'OLE2 MS-OVBA vbaProject.bin container.',
        warnings,
      };
    }
    if (hasWorkbook || lowName.endsWith('.xls')) {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'xls',
        summary: 'Legacy Excel BIFF8 (.xls) OLE2 workbook.',
        warnings,
        optionalModules: ['excel'],
      };
    }
    return {
      detected: false,
      runtimeId: null,
      format: null,
      summary: 'OLE2 compound document does not contain a recognized Excel workbook or VBA project stream.',
      warnings,
    };
  }

  // 9. ZIP container (APK, IPA, Office OOXML/Access/VBA bundles, BI PBIP/PBIX/PBIT, or JAR) — structural entries only
  if (b0 === 0x50 && b1 === 0x4b && b2 === 0x03 && b3 === 0x04) {
    const hints = inspectZipArchiveHints(bytes);
    if (hints.hasAndroidManifest || hints.hasDex) {
      return {
        detected: true,
        runtimeId: 'zipp-android',
        format: 'apk',
        summary: 'Android APK archive (AndroidManifest.xml / classes.dex detected).',
        warnings,
      };
    }
    if (hints.hasPayloadApp) {
      return {
        detected: true,
        runtimeId: 'zipp-ios',
        format: 'ipa',
        summary: 'iOS IPA archive (Payload/*.app/ detected; requires experimental zipp-ios audit & opt-in).',
        warnings: ['Encrypted App Store IPAs are refused; only authorised unencrypted binaries targeting the documented subset are supported.'],
      };
    }
    if (!hints.hasSoftnManifestOrIndex) {
      if (hints.hasAccessExport) {
        return {
          detected: true,
          runtimeId: 'zipp-office',
          format: 'access-bundle',
          summary: 'ZIPP-Office Access Mode A bundle (access-export.json detected).',
          warnings,
          optionalModules: ['access'],
        };
      }
      if (hints.hasExcelWorkbookBin) {
        return {
          detected: true,
          runtimeId: 'zipp-office',
          format: 'xlsb',
          summary: 'Excel Binary Workbook (.xlsb, xl/workbook.bin detected).',
          warnings,
          optionalModules: ['excel'],
        };
      }
      if (hints.hasExcelWorkbookXml) {
        const isMacro = hints.hasExcelVba || /\.xlsm$/i.test(fileName);
        return {
          detected: true,
          runtimeId: 'zipp-office',
          format: isMacro ? 'xlsm' : 'xlsx',
          summary: isMacro
            ? 'Excel macro-enabled workbook (.xlsm, xl/workbook.xml + vbaProject.bin detected).'
            : 'Excel OOXML workbook (.xlsx, xl/workbook.xml detected).',
          warnings,
          optionalModules: ['excel'],
        };
      }
      if (hints.hasVbaProjectJson) {
        return {
          detected: true,
          runtimeId: 'zipp-office',
          format: 'vba-project',
          summary: 'ZIPP-Office VBA project archive (vba-project.json detected).',
          warnings,
        };
      }
      if (hints.hasPbip) {
        return {
          detected: true,
          runtimeId: 'zipp-bi',
          format: 'pbip-zip',
          summary: 'ZIPP-BI PBIP/PBIR/TMDL analytics project archive.',
          warnings,
        };
      }
      if (hints.hasPbixLayout) {
        const isTemplate = /\.pbit$/i.test(fileName);
        return {
          detected: true,
          runtimeId: 'zipp-bi',
          format: isTemplate ? 'pbit' : 'pbix',
          summary: isTemplate
            ? 'Power BI template (.pbit) archive (inspect-only in zipp-bi).'
            : 'Power BI binary package (.pbix) archive (inspect-only in zipp-bi).',
          warnings: ['PBIX/PBIT binary archives are inspect-only in zipp-bi; export as PBIP or FormLogic bi-native for interactive execution.'],
        };
      }
    }
    if (hints.hasMetaInf || /\.jar$/i.test(fileName)) {
      return {
        detected: true,
        runtimeId: 'zipp-android',
        format: 'jar',
        summary: 'Java Archive (JAR) container.',
        warnings,
      };
    }
    return {
      detected: false,
      runtimeId: null,
      format: null,
      summary: 'ZIP archive does not contain recognizable APK, IPA, Office, BI, or JAR structural markers.',
      warnings,
    };
  }

  // 10. Structured UTF-8 JSON / VBA source inputs for zipp-bi and zipp-office
  const sampleText = ASCII_DECODER.decode(bytes.subarray(0, Math.min(bytes.byteLength, 16384)));
  const trimmed = sampleText.replace(/^\u00ef\u00bb\u00bf/, '').trimStart();
  if (trimmed.startsWith('{')) {
    if (/"kind"\s*:\s*"zipp-bi-native-bundle"/.test(trimmed)) {
      return {
        detected: true,
        runtimeId: 'zipp-bi',
        format: 'bi-native',
        summary: 'ZIPP-BI FormLogic native analytics dashboard bundle.',
        warnings,
      };
    }
    if (
      /access-export\.json$/i.test(fileName) ||
      (/\.json$/i.test(fileName) &&
        /"tables"\s*:/.test(trimmed) &&
        (/"forms"\s*:/.test(trimmed) || /"queries"\s*:/.test(trimmed) || /"reports"\s*:/.test(trimmed)))
    ) {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'access-bundle',
        summary: 'ZIPP-Office Access Mode A JSON bundle.',
        warnings,
        optionalModules: ['access'],
      };
    }
    if (
      /vba-project\.json$/i.test(fileName) ||
      (/\.json$/i.test(fileName) &&
        /"modules"\s*:\s*\[/.test(trimmed) &&
        /"name"\s*:/.test(trimmed) &&
        /\b(?:Sub|Function)\b/i.test(trimmed))
    ) {
      return {
        detected: true,
        runtimeId: 'zipp-office',
        format: 'vba-project',
        summary: 'ZIPP-Office VBA project JSON manifest.',
        warnings,
      };
    }
  }
  if (
    /\.(?:bas|cls|frm|vba)$/i.test(fileName) &&
    (/^\s*Attribute\s+VB_Name\b/im.test(trimmed) ||
      /^\s*(?:Option\s+(?:Explicit|Compare|Base)|(?:Public|Private)\s+)?(?:Sub|Function)\s+[A-Za-z_]/im.test(trimmed))
  ) {
    return {
      detected: true,
      runtimeId: 'zipp-office',
      format: 'vba-source',
      summary: 'Visual Basic for Applications (.bas/.cls/.vba) source module.',
      warnings,
    };
  }

  return {
    detected: false,
    runtimeId: null,
    format: null,
    summary:
      'Unrecognized binary format (expected managed .NET/VB6 PE, SWF/ZBC, APK/DEX/JAR, unencrypted IPA/Mach-O, Office VBA/Access/Excel, or BI PBIP/bi-native).',
    warnings,
  };
}
