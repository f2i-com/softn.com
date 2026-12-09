//! HTML5 Security Sanitizer, Script/Style Extractor, Seed Tree Builder, and DOM-Op Validator.
//!
//! Enforces ONE unified host security policy for both:
//! 1. Initial HTML documents parsed from `.softn` bundles (`prepare_html_document`)
//! 2. Dynamic `DomOp` mutations arriving from Worker-isolated guest scripts (`validate_dom_ops`)
//!
//! Zero untrusted `<script>`, `on*` inline handlers, `javascript:` URLs, `<iframe>`, or
//! unallowlisted external assets can ever enter the host's closed `ShadowRoot`.

use crate::archive::{resolve_vfs_path, ContainerArchive};
use crate::css::sanitize_css;
use crate::egress::{check_external_url, is_safe_data_url, EgressPolicy};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};

pub const FORBIDDEN_ELEMENTS: &[&str] = &[
    "script",
    "iframe",
    "frame",
    "frameset",
    "object",
    "embed",
    "applet",
    "base",
    "link",
    "meta",
    "noscript",
    "portal",
    "fencedframe",
    "softn-app",
    "foreignobject",
    "set",
    "animate",
    "animatemotion",
    "animatetransform",
    "discard",
    "mpath",
    "feimage",
];

pub const ALLOWED_UI_EXTENSIONS: &[&str] = &[
    "softn-chart",
    "softn-datagrid",
    "softn-scene3d",
    "softn-tilemap",
    "softn-pixelcanvas",
    "softn-panview",
    "softn-filechooser",
    "softn-microphone",
];

const VOID_ELEMENTS: &[&str] = &[
    "area", "base", "br", "col", "embed", "frame", "hr", "img", "input", "link", "meta", "param",
    "source", "track", "wbr",
];

const URL_ATTRS: &[&str] = &[
    "src",
    "href",
    "poster",
    "action",
    "cite",
    "data",
    "xlink:href",
];

const BLOCKED_ATTRS: &[&str] = &[
    "srcdoc",
    "srcset",
    "imagesrcset",
    "ping",
    "background",
    "is",
    "xml:base",
    "attributionsrc",
    "browsingtopics",
    "formaction",
    "lowsrc",
    "dynsrc",
    "longdesc",
    "archive",
    "codebase",
    "usemap",
    "profile",
    "manifest",
    "data-softn-id",
    "data-softn-viewport",
    "data-softn-href",
];

const SVG_PAINT_ATTRS: &[&str] = &[
    "fill",
    "stroke",
    "filter",
    "clip-path",
    "mask",
    "mask-image",
    "marker",
    "marker-start",
    "marker-mid",
    "marker-end",
    "cursor",
    "offset-path",
    "shape-outside",
];

fn is_valid_attr_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.is_empty() || bytes.len() > 128 {
        return false;
    }
    let first = bytes[0];
    if !(first.is_ascii_alphabetic() || first == b'_' || first == b':') {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|&b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.' | b':'))
}

const CANVAS_ALLOWED_PROPS: &[&str] = &[
    "fillStyle",
    "strokeStyle",
    "globalAlpha",
    "globalCompositeOperation",
    "lineWidth",
    "lineCap",
    "lineJoin",
    "miterLimit",
    "lineDashOffset",
    "font",
    "textAlign",
    "textBaseline",
    "direction",
    "shadowBlur",
    "shadowColor",
    "shadowOffsetX",
    "shadowOffsetY",
    "imageSmoothingEnabled",
    "imageSmoothingQuality",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtractedScript {
    pub id: usize,
    pub kind: String,     // "classic" | "module" | "importmap"
    pub language: String, // "javascript" | "typescript" | "python"
    pub src: Option<String>,
    pub code: String,
    pub defer: bool,
    pub r#async: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SeedNode {
    pub id: i32,
    /// `"el"`, `"text"`, or `"comment"`
    pub kind: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tag: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ns: Option<String>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub attrs: BTreeMap<String, String>,
    /// Inline `on*` handlers stripped from host DOM and forwarded strictly to Worker VM
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub handlers: BTreeMap<String, String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub children: Vec<SeedNode>,
}

const MAX_HTML_DEPTH: usize = 256;

impl Drop for SeedNode {
    fn drop(&mut self) {
        if self.children.is_empty() {
            return;
        }
        let mut pending = std::mem::take(&mut self.children);
        while let Some(mut child) = pending.pop() {
            if !child.children.is_empty() {
                pending.extend(std::mem::take(&mut child.children));
            }
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedDocument {
    pub title: String,
    pub lang: Option<String>,
    pub body_attrs: BTreeMap<String, String>,
    pub body_children: Vec<SeedNode>,
    pub styles: Vec<String>,
    pub uses_softn_ui_css: bool,
    pub scripts: Vec<ExtractedScript>,
    pub import_map: BTreeMap<String, String>,
    pub next_node_id: i32,
    pub asset_paths: Vec<String>,
    pub blocked_urls: Vec<String>,
}

/// Validate a raw tag name (stripping namespace prefixes like `svg:script` first!).
pub fn host_element_name(raw_tag: &str, ns: Option<&str>) -> Option<String> {
    let local = match raw_tag.rfind(':') {
        Some(idx) => &raw_tag[idx + 1..],
        None => raw_tag,
    };
    if local.is_empty()
        || !local.as_bytes()[0].is_ascii_alphabetic()
        || !local
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.'))
    {
        return None;
    }
    let lower = local.to_ascii_lowercase();
    if FORBIDDEN_ELEMENTS.contains(&lower.as_str()) {
        return None;
    }
    if ns.is_some() {
        Some(local.to_string())
    } else {
        Some(lower)
    }
}

pub fn is_canvas_property_allowed(prop: &str, value: &Value) -> bool {
    if !CANVAS_ALLOWED_PROPS.contains(&prop) {
        return false;
    }
    // Reject URL references in any string value (e.g. CSS filters)
    if let Some(s) = value.as_str() {
        if s.to_ascii_lowercase().contains("url(") {
            return false;
        }
    }
    true
}

/// Resolve and sanitize a host attribute URL (`src`, `href`, `poster`, etc.).
/// Returns `Some(rewritten)` where VFS paths become `vfs:<path>` for the host to bind to `blob:` URLs,
/// or `None` if blocked.
pub fn sanitize_asset_url(
    raw: &str,
    base_page: &str,
    policy: &EgressPolicy,
    is_anchor_href: bool,
    archive: Option<&ContainerArchive>,
    asset_paths: &mut Vec<String>,
    blocked_urls: &mut Vec<String>,
) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Some(String::new());
    }
    if trimmed.starts_with('#') {
        return Some(trimmed.to_string());
    }
    // Strip ASCII C0 control characters & tab/CR/LF (which WHATWG URL parsers ignore
    // inside scheme names like `java\tscript:` or `\x01javascript:`) before checking schemes.
    let compact_lower: String = trimmed
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        .map(|c| c.to_ascii_lowercase())
        .collect();
    if compact_lower.starts_with("javascript:")
        || compact_lower.starts_with("vbscript:")
        || compact_lower.starts_with("file:")
    {
        blocked_urls.push(trimmed.to_string());
        return None;
    }
    if compact_lower.starts_with("data:") {
        if trimmed.chars().all(|c| !c.is_control()) && is_safe_data_url(trimmed) {
            return Some(trimmed.to_string());
        }
        blocked_urls.push(trimmed.to_string());
        return None;
    }
    if compact_lower.starts_with("blob:https://app.softn.local/") && trimmed.chars().all(|c| !c.is_control()) {
        return Some(trimmed.to_string());
    }
    if compact_lower.starts_with("http://") || compact_lower.starts_with("https://") {
        // Anchors `<a href="https://...">` are allowed to open safely in a new tab (`rel="noopener noreferrer"`).
        if is_anchor_href && trimmed.chars().all(|c| !c.is_control()) {
            return Some(trimmed.to_string());
        }
        let decision = check_external_url(trimmed, policy, false);
        if decision.allowed {
            return decision.normalized_url;
        }
        blocked_urls.push(trimmed.to_string());
        return None;
    }
    if compact_lower.starts_with("mailto:") && is_anchor_href && trimmed.chars().all(|c| !c.is_control()) {
        return Some(trimmed.to_string());
    }
    // Otherwise resolve against the container VFS
    let vfs = if let Some(arch) = archive {
        arch.resolve_frontend_path(trimmed, base_page)
    } else {
        resolve_vfs_path(trimmed, base_page)
    };
    match vfs {
        Some(p) => {
            if let Some(arch) = archive {
                if arch.is_frontend_private_path(&p) {
                    blocked_urls.push(trimmed.to_string());
                    return None;
                }
            }
            if !asset_paths.contains(&p) {
                asset_paths.push(p.clone());
            }
            Some(format!("vfs:{p}"))
        }
        None => {
            blocked_urls.push(trimmed.to_string());
            None
        }
    }
}

fn decode_basic_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let search_end = (i + 16).min(bytes.len());
            if let Some(semi) = bytes[i..search_end].iter().position(|&b| b == b';') {
                let entity = &s[i + 1..i + semi];
                let decoded = match entity {
                    "amp" => Some("&".to_string()),
                    "lt" => Some("<".to_string()),
                    "gt" => Some(">".to_string()),
                    "quot" => Some("\"".to_string()),
                    "apos" | "#39" => Some("'".to_string()),
                    "nbsp" => Some("\u{00A0}".to_string()),
                    "mdash" => Some("—".to_string()),
                    "ndash" => Some("–".to_string()),
                    "hellip" => Some("…".to_string()),
                    "copy" => Some("©".to_string()),
                    "times" => Some("×".to_string()),
                    _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                        u32::from_str_radix(&entity[2..], 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ if entity.starts_with('#') => entity[1..]
                        .parse::<u32>()
                        .ok()
                        .and_then(char::from_u32)
                        .map(|c| c.to_string()),
                    _ => None,
                };
                if let Some(d) = decoded {
                    out.push_str(&d);
                    i += semi + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

#[derive(Debug)]
enum HtmlToken {
    StartTag {
        name: String,
        attrs: Vec<(String, String)>,
        self_closing: bool,
    },
    EndTag(String),
    Text(String),
    Comment,
}

fn tokenize_html(html: &str) -> Vec<HtmlToken> {
    let mut tokens = Vec::new();
    let bytes = html.as_bytes();
    let len = bytes.len();
    let mut i = 0;

    while i < len {
        if bytes[i] != b'<' {
            let start = i;
            while i < len && bytes[i] != b'<' {
                i += 1;
            }
            tokens.push(HtmlToken::Text(decode_basic_entities(&html[start..i])));
            continue;
        }

        // Comment `<!-- ... -->`
        if html[i..].starts_with("<!--") {
            let start = i + 4;
            let end = html[start..].find("-->").map(|o| start + o).unwrap_or(len);
            tokens.push(HtmlToken::Comment);
            i = (end + 3).min(len);
            continue;
        }

        // DOCTYPE / XML processing instructions `<!...>` or `<?...>`
        if i + 1 < len && (bytes[i + 1] == b'!' || bytes[i + 1] == b'?') {
            let end = html[i..].find('>').map(|o| i + o + 1).unwrap_or(len);
            i = end;
            continue;
        }

        // End tag `</name>`
        if i + 1 < len && bytes[i + 1] == b'/' {
            let start = i + 2;
            let end = html[start..].find('>').map(|o| start + o).unwrap_or(len);
            let name = html[start..end].trim().to_ascii_lowercase();
            tokens.push(HtmlToken::EndTag(name));
            i = (end + 1).min(len);
            continue;
        }

        // Start tag
        i += 1; // skip '<'
        let name_start = i;
        while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' && bytes[i] != b'/' {
            i += 1;
        }
        if i == name_start {
            tokens.push(HtmlToken::Text("<".into()));
            continue;
        }
        let tag_name = html[name_start..i].to_string();
        let lower_tag = tag_name.to_ascii_lowercase();

        let mut attrs = Vec::new();
        let mut self_closing = false;

        while i < len {
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            if i >= len {
                break;
            }
            if bytes[i] == b'>' {
                i += 1;
                break;
            }
            if bytes[i] == b'/' && i + 1 < len && bytes[i + 1] == b'>' {
                self_closing = true;
                i += 2;
                break;
            }
            if bytes[i] == b'/' {
                i += 1;
                continue;
            }

            let attr_start = i;
            while i < len
                && !bytes[i].is_ascii_whitespace()
                && !matches!(bytes[i], b'=' | b'>' | b'/')
            {
                i += 1;
            }
            let attr_name = html[attr_start..i].to_string();
            while i < len && bytes[i].is_ascii_whitespace() {
                i += 1;
            }
            let attr_val = if i < len && bytes[i] == b'=' {
                i += 1;
                while i < len && bytes[i].is_ascii_whitespace() {
                    i += 1;
                }
                if i < len && (bytes[i] == b'"' || bytes[i] == b'\'') {
                    let quote = bytes[i];
                    i += 1;
                    let vstart = i;
                    while i < len && bytes[i] != quote {
                        i += 1;
                    }
                    let val = decode_basic_entities(&html[vstart..i]);
                    if i < len {
                        i += 1;
                    }
                    val
                } else {
                    let vstart = i;
                    while i < len && !bytes[i].is_ascii_whitespace() && bytes[i] != b'>' {
                        i += 1;
                    }
                    decode_basic_entities(&html[vstart..i])
                }
            } else {
                String::new()
            };
            if !attr_name.is_empty() {
                attrs.push((attr_name, attr_val));
            }
        }

        // Raw-text elements (`<script>`, `<style>`, `<title>`, `<textarea>`, `<xmp>`, including prefixed `svg:style`) read verbatim until closing tag.
        let local_lower_tag = lower_tag.rsplit_once(':').map(|(_, r)| r).unwrap_or(&lower_tag);
        if !self_closing && matches!(local_lower_tag, "script" | "style" | "title" | "textarea" | "xmp") {
            let close_pat = format!("</{lower_tag}");
            let close_bytes = close_pat.as_bytes();
            let raw_end = {
                let mut pos = i;
                let mut found = len;
                while pos + close_bytes.len() <= len {
                    if bytes[pos] == b'<'
                        && bytes[pos + 1] == b'/'
                        && bytes[pos..pos + close_bytes.len()].eq_ignore_ascii_case(close_bytes)
                    {
                        let after = pos + close_bytes.len();
                        if after >= len
                            || matches!(bytes[after], b'>' | b'/' | b' ' | b'\t' | b'\n' | b'\r')
                        {
                            found = pos;
                            break;
                        }
                    }
                    pos += 1;
                }
                found
            };
            let raw_body = html[i..raw_end].to_string();
            tokens.push(HtmlToken::StartTag {
                name: tag_name,
                attrs,
                self_closing: false,
            });
            if !raw_body.is_empty() {
                tokens.push(HtmlToken::Text(raw_body));
            }
            if raw_end < len {
                let close_gt = html[raw_end..].find('>').map(|o| raw_end + o + 1).unwrap_or(len);
                tokens.push(HtmlToken::EndTag(lower_tag));
                i = close_gt;
            } else {
                i = len;
            }
            continue;
        }

        tokens.push(HtmlToken::StartTag {
            name: tag_name,
            attrs,
            self_closing: self_closing || VOID_ELEMENTS.contains(&lower_tag.as_str()),
        });
    }

    tokens
}

/// Parse, sanitize, and prepare an HTML page from a SoftN container for zero-script host rendering.
pub fn prepare_html_document(
    html: &str,
    base_page: &str,
    policy: &EgressPolicy,
    archive: Option<&ContainerArchive>,
) -> PreparedDocument {
    let tokens = tokenize_html(html);
    let mut title = String::new();
    let mut lang: Option<String> = None;
    let mut body_attrs = BTreeMap::new();
    let mut styles = Vec::new();
    let mut uses_softn_ui_css = false;
    let mut scripts = Vec::new();
    let mut import_map = BTreeMap::new();
    let mut asset_paths = Vec::new();
    let mut blocked_urls = Vec::new();
    let mut next_id: i32 = 2;

    // Simple stack for building body SeedNodes
    struct OpenFrame {
        tag_lower: String,
        node: SeedNode,
    }
    let mut stack: Vec<OpenFrame> = Vec::new();
    let mut body_children: Vec<SeedNode> = Vec::new();

    let mut in_head = false;
    let mut in_title = false;
    let mut in_style = false;
    let mut style_buf = String::new();
    let mut in_script: Option<(String, String, Option<String>, bool, bool)> = None;
    let mut script_buf = String::new();
    let mut skip_forbidden_stack: Vec<String> = Vec::new();
    let mut svg_depth: usize = 0;

    let push_node = |node: SeedNode, stack: &mut Vec<OpenFrame>, body_children: &mut Vec<SeedNode>| {
        if let Some(parent) = stack.last_mut() {
            parent.node.children.push(node);
        } else {
            body_children.push(node);
        }
    };

    for tok in tokens {
        match tok {
            HtmlToken::StartTag {
                name,
                attrs,
                self_closing,
            } => {
                let lower = name.to_ascii_lowercase();
                let local_lower = lower.rsplit_once(':').map(|(_, r)| r).unwrap_or(&lower);
                if let Some(top_forbidden) = skip_forbidden_stack.last() {
                    if !self_closing && &lower == top_forbidden {
                        skip_forbidden_stack.push(lower);
                    }
                    continue;
                }

                if lower == "html" {
                    for (k, v) in attrs {
                        let kl = k.to_ascii_lowercase();
                        if kl == "lang" {
                            lang = Some(v.clone());
                        }
                        if matches!(kl.as_str(), "class" | "lang" | "dir")
                            || (kl.starts_with("data-") && !kl.starts_with("data-softn-"))
                        {
                            body_attrs.entry(kl).or_insert(v);
                        }
                    }
                    continue;
                }
                if lower == "head" {
                    in_head = !self_closing;
                    continue;
                }
                if lower == "body" {
                    in_head = false;
                    for (k, v) in attrs {
                        let kl = k.to_ascii_lowercase();
                        if matches!(kl.as_str(), "class" | "id" | "lang" | "dir" | "role" | "title")
                            || (kl.starts_with("data-") && !kl.starts_with("data-softn-"))
                            || kl.starts_with("aria-")
                        {
                            body_attrs.insert(kl, v);
                        } else if kl == "style" {
                            let san = sanitize_css(&v, |u| {
                                sanitize_asset_url(
                                    u,
                                    base_page,
                                    policy,
                                    false,
                                    archive,
                                    &mut asset_paths,
                                    &mut blocked_urls,
                                )
                            });
                            body_attrs.insert("style".into(), san.css);
                        }
                    }
                    continue;
                }
                if lower == "title" && svg_depth == 0 {
                    if !self_closing {
                        in_title = true;
                    }
                    continue;
                }
                if lower == "meta" {
                    // Never allow `<meta http-equiv="refresh">` or CSP injection
                    continue;
                }
                if lower == "link" {
                    let mut rel = String::new();
                    let mut href = String::new();
                    for (k, v) in &attrs {
                        if k.eq_ignore_ascii_case("rel") {
                            rel = v.to_ascii_lowercase();
                        } else if k.eq_ignore_ascii_case("href") {
                            href = v.trim().to_string();
                        }
                    }
                    if rel.split_whitespace().any(|r| r == "stylesheet") {
                        if href == "softn:ui.css" {
                            uses_softn_ui_css = true;
                        } else if let Some(arch) = archive {
                            if let Some(vfs) = arch.resolve_frontend_path(&href, base_page) {
                                if !arch.is_frontend_private_path(&vfs) {
                                    if let Some(css_text) = arch.read_text(&vfs) {
                                        let san = sanitize_css(css_text, |u| {
                                            sanitize_asset_url(
                                                u,
                                                &vfs,
                                                policy,
                                                false,
                                                archive,
                                                &mut asset_paths,
                                                &mut blocked_urls,
                                            )
                                        });
                                        styles.push(san.css);
                                    }
                                }
                            }
                        }
                    }
                    continue;
                }
                if local_lower == "style" {
                    if !self_closing {
                        in_style = true;
                        style_buf.clear();
                    }
                    continue;
                }
                if lower == "script" {
                    let mut stype = String::new();
                    let mut src = None;
                    let mut defer = false;
                    let mut is_async = false;
                    for (k, v) in &attrs {
                        match k.to_ascii_lowercase().as_str() {
                            "type" => stype = v.trim().to_ascii_lowercase(),
                            "src" => src = Some(v.trim().to_string()),
                            "defer" => defer = true,
                            "async" => is_async = true,
                            _ => {}
                        }
                    }
                    let (kind, language) = if stype == "importmap" {
                        ("importmap".into(), "json".into())
                    } else if stype == "module" {
                        let lang = match src.as_deref() {
                            Some(s) if s.ends_with(".tsx") => "tsx",
                            Some(s) if s.ends_with(".ts") => "typescript",
                            Some(s) if s.ends_with(".jsx") => "jsx",
                            _ => "javascript",
                        };
                        ("module".into(), lang.into())
                    } else if stype == "text/tsx" || stype.contains("tsx") {
                        ("module".into(), "tsx".into())
                    } else if stype == "text/jsx" || stype == "text/babel" || stype.contains("jsx") {
                        ("module".into(), "jsx".into())
                    } else if stype.contains("typescript") {
                        ("module".into(), "typescript".into())
                    } else if stype.contains("python") {
                        ("classic".into(), "python".into())
                    } else if stype.is_empty()
                        || stype.contains("javascript")
                        || stype.contains("ecmascript")
                    {
                        let lang = match src.as_deref() {
                            Some(s) if s.ends_with(".jsx") => "jsx",
                            Some(s) if s.ends_with(".tsx") => "tsx",
                            _ => "javascript",
                        };
                        ("classic".into(), lang.into())
                    } else {
                        // Non-executable data script (e.g. `application/json`) — skip execution
                        if !self_closing {
                            skip_forbidden_stack.push(lower);
                        }
                        continue;
                    };
                    if self_closing {
                        if let Some(src_url) = src {
                            let code = archive
                                .and_then(|a| a.resolve_frontend_path(&src_url, base_page))
                                .filter(|p| !archive.is_some_and(|a| a.is_frontend_private_path(p)))
                                .and_then(|p| archive.and_then(|a| a.read_text(&p)).map(str::to_string))
                                .unwrap_or_default();
                            scripts.push(ExtractedScript {
                                id: scripts.len(),
                                kind,
                                language,
                                src: Some(src_url),
                                code,
                                defer,
                                r#async: is_async,
                            });
                        }
                    } else {
                        in_script = Some((kind, language, src, defer, is_async));
                        script_buf.clear();
                    }
                    continue;
                }

                // Forbidden element check (including `svg:script`, `iframe`, `object`, `softn-app`, etc.)
                let ns = if local_lower == "svg" || svg_depth > 0 {
                    Some("svg")
                } else {
                    None
                };
                let Some(safe_tag) = host_element_name(&name, ns) else {
                    if !self_closing {
                        skip_forbidden_stack.push(lower);
                    }
                    continue;
                };
                if safe_tag.eq_ignore_ascii_case("style") {
                    if !self_closing {
                        skip_forbidden_stack.push(lower);
                    }
                    continue;
                }
                if in_head {
                    continue;
                }
                if local_lower == "svg" && !self_closing {
                    svg_depth += 1;
                }

                let mut clean_attrs = BTreeMap::new();
                let mut handlers = BTreeMap::new();
                let is_anchor = safe_tag.eq_ignore_ascii_case("a");
                let is_use = safe_tag.eq_ignore_ascii_case("use");
                let is_img = safe_tag.eq_ignore_ascii_case("img");

                for (k, v) in attrs {
                    let kl = k.to_ascii_lowercase();
                    if kl.starts_with("on") && kl.len() > 2 {
                        handlers.insert(kl[2..].to_string(), v);
                        continue;
                    }
                    if !is_valid_attr_name(&k) || BLOCKED_ATTRS.contains(&kl.as_str()) {
                        continue;
                    }
                    if kl == "style" || (SVG_PAINT_ATTRS.contains(&kl.as_str()) && v.contains('(')) {
                        let san = sanitize_css(&v, |u| {
                            sanitize_asset_url(
                                u,
                                base_page,
                                policy,
                                false,
                                archive,
                                &mut asset_paths,
                                &mut blocked_urls,
                            )
                        });
                        clean_attrs.insert(if kl == "style" { "style".into() } else if ns.is_some() { k } else { kl }, san.css);
                        continue;
                    }
                    if URL_ATTRS.contains(&kl.as_str()) {
                        if is_use && (kl == "href" || kl == "xlink:href") {
                            let trimmed = v.trim();
                            if trimmed.starts_with('#') && !trimmed.chars().any(|c| c.is_control()) {
                                clean_attrs.insert(if ns.is_some() { k } else { kl }, trimmed.to_string());
                            } else {
                                blocked_urls.push(v);
                            }
                            continue;
                        }
                        if is_img && kl == "src" && is_safe_img_svg_data_url(&v) {
                            clean_attrs.insert("src".into(), v.trim().to_string());
                            continue;
                        }
                        if let Some(safe_url) = sanitize_asset_url(
                            &v,
                            base_page,
                            policy,
                            is_anchor && kl == "href",
                            archive,
                            &mut asset_paths,
                            &mut blocked_urls,
                        ) {
                            clean_attrs.insert(if ns.is_some() { k } else { kl }, safe_url);
                        }
                        continue;
                    }
                    clean_attrs.insert(if ns.is_some() { k } else { kl }, v);
                }

                let id = next_id;
                next_id += 1;
                let node = SeedNode {
                    id,
                    kind: "el".into(),
                    tag: Some(safe_tag),
                    ns: ns.map(str::to_string),
                    attrs: clean_attrs,
                    handlers,
                    text: None,
                    children: Vec::new(),
                };
                if self_closing || stack.len() >= MAX_HTML_DEPTH {
                    push_node(node, &mut stack, &mut body_children);
                } else {
                    stack.push(OpenFrame {
                        tag_lower: lower,
                        node,
                    });
                }
            }
            HtmlToken::EndTag(lower) => {
                let local_lower = lower.rsplit_once(':').map(|(_, r)| r).unwrap_or(&lower);
                if let Some(top_forbidden) = skip_forbidden_stack.last() {
                    if &lower == top_forbidden {
                        skip_forbidden_stack.pop();
                    }
                    continue;
                }
                if lower == "head" {
                    in_head = false;
                    continue;
                }
                if lower == "title" && in_title {
                    in_title = false;
                    continue;
                }
                if local_lower == "style" && in_style {
                    in_style = false;
                    let san = sanitize_css(&style_buf, |u| {
                        sanitize_asset_url(
                            u,
                            base_page,
                            policy,
                            false,
                            archive,
                            &mut asset_paths,
                            &mut blocked_urls,
                        )
                    });
                    styles.push(san.css);
                    style_buf.clear();
                    continue;
                }
                if lower == "script" {
                    if let Some((kind, language, src, defer, is_async)) = in_script.take() {
                        if kind == "importmap" {
                            if let Ok(val) = serde_json::from_str::<Value>(&script_buf) {
                                if let Some(imports) = val.get("imports").and_then(|v| v.as_object()) {
                                    for (k, v) in imports {
                                        if let Some(target) = v.as_str() {
                                            import_map.insert(k.clone(), target.to_string());
                                        }
                                    }
                                }
                            }
                        } else {
                            let resolved_code = if let Some(ref src_url) = src {
                                archive
                                    .and_then(|a| a.resolve_frontend_path(src_url, base_page))
                                    .filter(|p| !archive.is_some_and(|a| a.is_frontend_private_path(p)))
                                    .and_then(|p| archive.and_then(|a| a.read_text(&p)).map(str::to_string))
                                    .unwrap_or_default()
                            } else {
                                script_buf.clone()
                            };
                            scripts.push(ExtractedScript {
                                id: scripts.len(),
                                kind,
                                language,
                                src,
                                code: resolved_code,
                                defer,
                                r#async: is_async,
                            });
                        }
                        script_buf.clear();
                    }
                    continue;
                }
                if local_lower == "svg" {
                    svg_depth = svg_depth.saturating_sub(1);
                }
                if let Some(pos) = stack.iter().rposition(|f| f.tag_lower == lower) {
                    while stack.len() > pos {
                        let frame = stack.pop().unwrap();
                        push_node(frame.node, &mut stack, &mut body_children);
                    }
                }
            }
            HtmlToken::Text(text) => {
                if !skip_forbidden_stack.is_empty() {
                    continue;
                }
                if in_title {
                    title.push_str(&text);
                } else if in_style {
                    style_buf.push_str(&text);
                } else if in_script.is_some() {
                    script_buf.push_str(&text);
                } else if !in_head {
                    // Ignore pure inter-element whitespace directly under body
                    if stack.is_empty() && text.trim().is_empty() {
                        continue;
                    }
                    let id = next_id;
                    next_id += 1;
                    push_node(
                        SeedNode {
                            id,
                            kind: "text".into(),
                            tag: None,
                            ns: None,
                            attrs: BTreeMap::new(),
                            handlers: BTreeMap::new(),
                            text: Some(text),
                            children: Vec::new(),
                        },
                        &mut stack,
                        &mut body_children,
                    );
                }
            }
            HtmlToken::Comment => {}
        }
    }

    // Flush any unclosed tags
    while let Some(frame) = stack.pop() {
        push_node(frame.node, &mut stack, &mut body_children);
    }

    PreparedDocument {
        title: title.trim().to_string(),
        lang,
        body_attrs,
        body_children,
        styles,
        uses_softn_ui_css,
        scripts,
        import_map,
        next_node_id: next_id,
        asset_paths,
        blocked_urls,
    }
}

/// Persistent cross-batch DOM validator state so tag identity (`<a>`, `<img>`, `<style>`)
/// cannot be spoofed or bypassed across separate `validate_dom_ops` calls.
#[derive(Default, Clone, Debug)]
pub struct DomValidatorState {
    pub node_tags: HashMap<i64, String>,
    pub style_ids: HashSet<i64>,
}

impl DomValidatorState {
    pub fn reset_from_seed(&mut self, nodes: &[SeedNode]) {
        self.node_tags.clear();
        self.style_ids.clear();
        self.record_seed_nodes(nodes);
    }

    fn record_seed_nodes(&mut self, nodes: &[SeedNode]) {
        let mut stack: Vec<&SeedNode> = nodes.iter().collect();
        while let Some(n) = stack.pop() {
            if let Some(ref tag) = n.tag {
                let id = n.id as i64;
                if tag == "style" {
                    self.style_ids.insert(id);
                }
                self.node_tags.insert(id, tag.clone());
            }
            if !n.children.is_empty() {
                stack.extend(n.children.iter());
            }
        }
    }
}

/// Validate a batch of guest `DomOp`s against the container's security & egress policy.
pub fn validate_dom_ops(
    ops: &[Value],
    base_page: &str,
    policy: &EgressPolicy,
    archive: Option<&ContainerArchive>,
) -> Vec<Value> {
    let mut state = DomValidatorState::default();
    validate_dom_ops_stateful(ops, base_page, policy, archive, &mut state)
}

pub fn validate_dom_ops_stateful(
    ops: &[Value],
    base_page: &str,
    policy: &EgressPolicy,
    archive: Option<&ContainerArchive>,
    state: &mut DomValidatorState,
) -> Vec<Value> {
    let mut safe_ops = Vec::with_capacity(ops.len());
    let mut asset_paths = Vec::new();
    let mut blocked_urls = Vec::new();

    for op in ops {
        let Some(arr) = op.as_array() else {
            continue;
        };
        let Some(kind) = arr.first().and_then(|v| v.as_str()) else {
            continue;
        };
        match kind {
            "e" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 {
                    continue;
                }
                let Some(raw_tag) = arr.get(2).and_then(|v| v.as_str()) else {
                    continue;
                };
                let ns = match arr.get(4).and_then(|v| v.as_str()) {
                    None | Some("") => None,
                    Some("svg") => Some("svg"),
                    Some("math") => Some("math"),
                    Some(_) => continue,
                };
                let Some(safe_tag) = host_element_name(raw_tag, ns) else {
                    continue;
                };
                if safe_tag.eq_ignore_ascii_case("style") {
                    state.style_ids.insert(id);
                } else {
                    state.style_ids.remove(&id);
                }
                state.node_tags.insert(id, safe_tag.clone());
                let is_anchor = safe_tag.eq_ignore_ascii_case("a");
                let is_img = safe_tag.eq_ignore_ascii_case("img");
                let is_use = safe_tag.eq_ignore_ascii_case("use");
                let mut clean_attrs = serde_json::Map::new();
                if let Some(attr_obj) = arr.get(3).and_then(|v| v.as_object()) {
                    for (k, v) in attr_obj {
                        if let Some((ck, cv)) = sanitize_single_attr(
                            k,
                            v.as_str().unwrap_or(""),
                            is_anchor,
                            is_img,
                            is_use,
                            base_page,
                            policy,
                            archive,
                            &mut asset_paths,
                            &mut blocked_urls,
                        ) {
                            clean_attrs.insert(ck, Value::String(cv));
                        }
                    }
                }
                let mut out = vec![
                    Value::String("e".into()),
                    Value::from(id),
                    Value::String(safe_tag),
                    Value::Object(clean_attrs),
                ];
                if let Some(ns_str) = ns {
                    out.push(Value::String(ns_str.into()));
                }
                safe_ops.push(Value::Array(out));
            }
            "a" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id < 1 || state.style_ids.contains(&id) {
                    continue;
                }
                let Some(name) = arr.get(2).and_then(|v| v.as_str()) else {
                    continue;
                };
                let val_str = arr.get(3).and_then(|v| v.as_str()).unwrap_or("");
                let (is_anchor, is_img, is_use) = match state.node_tags.get(&id) {
                    Some(tag) => (
                        tag.eq_ignore_ascii_case("a"),
                        tag.eq_ignore_ascii_case("img"),
                        tag.eq_ignore_ascii_case("use"),
                    ),
                    None => (false, false, false),
                };
                if let Some((ck, cv)) = sanitize_single_attr(
                    name,
                    val_str,
                    is_anchor,
                    is_img,
                    is_use,
                    base_page,
                    policy,
                    archive,
                    &mut asset_paths,
                    &mut blocked_urls,
                ) {
                    safe_ops.push(serde_json::json!(["a", id, ck, cv]));
                }
            }
            "ra" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id < 1 || state.style_ids.contains(&id) {
                    continue;
                }
                let name = arr.get(2).and_then(|v| v.as_str()).unwrap_or("");
                let lower = name.to_ascii_lowercase();
                if matches!(lower.as_str(), "data-softn-id" | "data-softn-viewport" | "data-softn-href") {
                    continue;
                }
                safe_ops.push(op.clone());
            }
            "t" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 || state.style_ids.contains(&id) {
                    continue;
                }
                safe_ops.push(op.clone());
            }
            "c" => {
                let Some(parent_id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if parent_id < 1 || state.style_ids.contains(&parent_id) {
                    continue;
                }
                let Some(children) = arr.get(2).and_then(|v| v.as_array()) else {
                    continue;
                };
                if children.iter().any(|c| c.as_i64().is_none_or(|cid| cid <= 1)) {
                    continue;
                }
                safe_ops.push(op.clone());
            }
            "rm" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 {
                    continue;
                }
                // Keep `id` tracked in `node_tags` and `style_ids` across detach (`rm`) so a
                // detached `<style>` or `<use>` node cannot be re-targeted untracked in later ops
                // (only an explicit `["e", id, ...]` replacement updates its tag/style classification).
                safe_ops.push(op.clone());
            }
            "x" | "m" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 {
                    continue;
                }
                safe_ops.push(op.clone());
            }
            "ev" => {
                safe_ops.push(op.clone());
            }
            "p" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id < 1 {
                    continue;
                }
                let prop = arr.get(2).and_then(|v| v.as_str()).unwrap_or("");
                if matches!(
                    prop,
                    "value"
                        | "checked"
                        | "indeterminate"
                        | "selected"
                        | "selectedIndex"
                        | "chosen"
                        | "scrollTop"
                        | "scrollLeft"
                        | "focus"
                        | "blur"
                        | "scrollIntoView"
                        | "volume"
                        | "muted"
                        | "loop"
                        | "currentTime"
                        | "playbackRate"
                        | "play"
                        | "pause"
                        | "load"
                        | "requestPointerLock"
                        | "exitPointerLock"
                ) {
                    safe_ops.push(op.clone());
                }
            }
            "css" => {
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 {
                    continue;
                }
                let raw_css = arr.get(2).and_then(|v| v.as_str()).unwrap_or("");
                let san = sanitize_css(raw_css, |u| {
                    sanitize_asset_url(
                        u,
                        base_page,
                        policy,
                        false,
                        archive,
                        &mut asset_paths,
                        &mut blocked_urls,
                    )
                });
                safe_ops.push(serde_json::json!(["css", id, san.css]));
            }
            "cv" => {
                // Filter Canvas 2D prop commands through allowlist
                let Some(id) = arr.get(1).and_then(|v| v.as_i64()) else {
                    continue;
                };
                if id <= 1 {
                    continue;
                }
                let Some(cmds) = arr.get(2).and_then(|v| v.as_array()) else {
                    continue;
                };
                let mut clean_cmds = Vec::with_capacity(cmds.len());
                for c in cmds {
                    if let Some(ca) = c.as_array() {
                        if ca.first().and_then(|v| v.as_str()) == Some("prop") {
                            let pname = ca.get(1).and_then(|v| v.as_str()).unwrap_or("");
                            let pval = ca.get(2).unwrap_or(&Value::Null);
                            if !is_canvas_property_allowed(pname, pval) {
                                continue;
                            }
                        }
                        clean_cmds.push(c.clone());
                    }
                }
                safe_ops.push(serde_json::json!(["cv", id, clean_cmds]));
            }
            _ => {}
        }
    }

    safe_ops
}

fn decode_base64_small(input: &str, max_bytes: usize) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut buf: u32 = 0;
    let mut bits: u8 = 0;
    for b in input.bytes() {
        if b.is_ascii_whitespace() {
            continue;
        }
        if b == b'=' {
            break;
        }
        let val = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' | b'-' => 62,
            b'/' | b'_' => 63,
            _ => return None,
        };
        buf = (buf << 6) | (val as u32);
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push(((buf >> bits) & 0xff) as u8);
            if out.len() > max_bytes {
                return None;
            }
        }
    }
    Some(out)
}

fn percent_decode_loose(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (
                (bytes[i + 1] as char).to_digit(16),
                (bytes[i + 2] as char).to_digit(16),
            ) {
                out.push(((hi << 4) | lo) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn decode_xml_entities_for_svg(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            // Allow padded numeric XML entities (`&#00000000106;`, `&#x00006a;`) up to 64 bytes
            let search_end = (i + 64).min(bytes.len());
            if let Some(semi) = bytes[i..search_end].iter().position(|&b| b == b';') {
                let entity = &s[i + 1..i + semi];
                let decoded = match entity {
                    "amp" => Some("&".to_string()),
                    "lt" => Some("<".to_string()),
                    "gt" => Some(">".to_string()),
                    "quot" => Some("\"".to_string()),
                    "apos" => Some("'".to_string()),
                    _ if entity.starts_with("#x") || entity.starts_with("#X") => {
                        let digits = entity[2..].trim_start_matches('0');
                        let hex = if digits.is_empty() { "0" } else { digits };
                        u32::from_str_radix(hex, 16)
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ if entity.starts_with('#') => {
                        let digits = entity[1..].trim_start_matches('0');
                        let dec = if digits.is_empty() { "0" } else { digits };
                        dec.parse::<u32>()
                            .ok()
                            .and_then(char::from_u32)
                            .map(|c| c.to_string())
                    }
                    _ => None,
                };
                if let Some(rep) = decoded {
                    out.push_str(&rep);
                    i += semi + 1;
                    continue;
                }
            }
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn has_forbidden_svg_tag(lower: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'<' {
            let mut j = i + 1;
            while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < bytes.len() && bytes[j] == b'/' {
                j += 1;
            }
            let start = j;
            while j < bytes.len()
                && (bytes[j].is_ascii_alphanumeric() || matches!(bytes[j], b'_' | b'-' | b':' | b'!'))
            {
                j += 1;
            }
            let raw_tag = &lower[start..j];
            let local = raw_tag.rsplit(':').next().unwrap_or(raw_tag);
            if matches!(
                local,
                "script"
                    | "foreignobject"
                    | "set"
                    | "animate"
                    | "animatemotion"
                    | "animatetransform"
                    | "discard"
                    | "mpath"
                    | "feimage"
                    | "style"
                    | "use"
                    | "image"
                    | "iframe"
                    | "object"
                    | "embed"
                    | "!doctype"
                    | "!entity"
            ) {
                return true;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    false
}

fn has_non_fragment_url_fn(lower: &str) -> bool {
    let bytes = lower.as_bytes();
    let mut i = 0;
    while i + 4 <= bytes.len() {
        if &bytes[i..i + 4] == b"url(" && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric()) {
            let mut j = i + 4;
            while j < bytes.len() && (bytes[j].is_ascii_whitespace() || matches!(bytes[j], b'"' | b'\'')) {
                j += 1;
            }
            if bytes.get(j) != Some(&b'#') {
                return true;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    false
}

fn decode_css_escapes_for_svg(input: &str) -> String {
    let chars: Vec<char> = input.chars().collect();
    let mut out = String::with_capacity(input.len());
    let mut i = 0;
    while i < chars.len() {
        if chars[i] == '\\' && i + 1 < chars.len() {
            let mut j = i + 1;
            let mut hex = String::new();
            while j < chars.len() && hex.len() < 6 && chars[j].is_ascii_hexdigit() {
                hex.push(chars[j]);
                j += 1;
            }
            if !hex.is_empty() {
                if let Ok(code) = u32::from_str_radix(&hex, 16) {
                    if let Some(ch) = char::from_u32(code) {
                        out.push(ch);
                    }
                }
                if j < chars.len() && chars[j].is_ascii_whitespace() {
                    j += 1;
                }
                i = j;
                continue;
            }
            out.push(chars[i + 1]);
            i += 2;
            continue;
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn is_safe_img_svg_data_url(raw: &str) -> bool {
    let trimmed = raw.trim();
    if trimmed.len() > 2 * 1024 * 1024 || trimmed.chars().any(|c| c.is_control()) {
        return false;
    }
    let Some((header, payload)) = trimmed.split_once(',') else {
        return false;
    };
    let header_lower = header.to_ascii_lowercase();
    let mut header_parts = header_lower.split(';').map(str::trim).filter(|p| !p.is_empty());
    if header_parts.next() != Some("data:image/svg+xml") {
        return false;
    }
    let mut is_base64 = false;
    for part in header_parts {
        if part == "base64" {
            is_base64 = true;
        } else if part == "utf8"
            || part == "utf-8"
            || part == "charset=utf-8"
            || part == "charset=utf8"
            || part == "charset=\"utf-8\""
            || part == "charset=\"utf8\""
        {
            // UTF-8 only (including ubiquitous `;utf8` shorthand); reject UTF-16 or arbitrary charsets
        } else {
            return false;
        }
    }
    let decoded = if is_base64 {
        let Some(bytes) = decode_base64_small(payload, 2 * 1024 * 1024) else {
            return false;
        };
        if bytes.len() >= 2
            && ((bytes[0] == 0xff && bytes[1] == 0xfe) || (bytes[0] == 0xfe && bytes[1] == 0xff))
        {
            return false;
        }
        let Ok(utf8) = std::str::from_utf8(&bytes) else {
            return false;
        };
        utf8.to_owned()
    } else {
        percent_decode_loose(payload)
    };
    let xml_decoded = decode_xml_entities_for_svg(&decoded);
    let lower = xml_decoded.to_ascii_lowercase();
    let css_unescaped = decode_css_escapes_for_svg(&xml_decoded).to_ascii_lowercase();
    let strip_ns = |s: &str| {
        s.replace("http://www.w3.org/2000/svg", "")
            .replace("https://www.w3.org/2000/svg", "")
            .replace("http://www.w3.org/1999/xlink", "")
            .replace("http://www.w3.org/1999/xhtml", "")
            .replace("http://www.w3.org/2000/xmlns/", "")
            .replace("http://www.w3.org/xml/1998/namespace", "")
    };
    let lower_no_ns = strip_ns(&lower);
    let css_no_ns = strip_ns(&css_unescaped);
    // Strip control/tab/CR/LF so `java&#x09;script:` and CSS escapes cannot split scheme checks
    let compact: String = lower_no_ns
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        .collect();
    let compact_css: String = css_no_ns
        .chars()
        .filter(|c| !c.is_control() && !matches!(c, '\t' | '\r' | '\n'))
        .collect();
    let has_dangerous_ref = |s: &str| {
        has_non_fragment_url_fn(s)
            || s.contains("@import")
            || s.contains("javascript:")
            || s.contains("vbscript:")
            || s.contains("data:")
            || s.contains("http://")
            || s.contains("https://")
            || s.contains("//")
    };
    if has_forbidden_svg_tag(&lower_no_ns)
        || has_forbidden_svg_tag(&compact)
        || has_dangerous_ref(&compact)
        || has_dangerous_ref(&compact_css)
    {
        return false;
    }
    let has_event_handler = |s: &str| {
        let bytes = s.as_bytes();
        for i in 0..bytes.len().saturating_sub(3) {
            if bytes[i] == b'o'
                && bytes[i + 1] == b'n'
                && bytes[i + 2].is_ascii_alphabetic()
                && (i == 0 || !bytes[i - 1].is_ascii_alphanumeric())
            {
                let mut j = i + 2;
                while j < bytes.len() && bytes[j].is_ascii_alphabetic() {
                    j += 1;
                }
                while j < bytes.len() && bytes[j].is_ascii_whitespace() {
                    j += 1;
                }
                if j < bytes.len() && bytes[j] == b'=' {
                    return true;
                }
            }
        }
        false
    };
    !(has_event_handler(&lower) || has_event_handler(&compact))
}

#[allow(clippy::too_many_arguments)]
fn sanitize_single_attr(
    name: &str,
    val: &str,
    is_anchor: bool,
    is_img: bool,
    is_use: bool,
    base_page: &str,
    policy: &EgressPolicy,
    archive: Option<&ContainerArchive>,
    asset_paths: &mut Vec<String>,
    blocked_urls: &mut Vec<String>,
) -> Option<(String, String)> {
    if !is_valid_attr_name(name) {
        return None;
    }
    let lower = name.to_ascii_lowercase();
    if (lower.starts_with("on") && lower.len() > 2) || BLOCKED_ATTRS.contains(&lower.as_str()) {
        return None;
    }
    if lower == "style" || (SVG_PAINT_ATTRS.contains(&lower.as_str()) && val.contains('(')) {
        let san = sanitize_css(val, |u| {
            sanitize_asset_url(u, base_page, policy, false, archive, asset_paths, blocked_urls)
        });
        return Some((if lower == "style" { "style".into() } else { name.to_string() }, san.css));
    }
    if URL_ATTRS.contains(&lower.as_str()) {
        if is_use && (lower == "href" || lower == "xlink:href") {
            let trimmed = val.trim();
            if trimmed.starts_with('#') && !trimmed.chars().any(|c| c.is_control()) {
                return Some((lower, trimmed.to_string()));
            }
            blocked_urls.push(val.to_string());
            return None;
        }
        if is_img && lower == "src" && is_safe_img_svg_data_url(val) {
            return Some((lower, val.trim().to_string()));
        }
        let safe = sanitize_asset_url(
            val,
            base_page,
            policy,
            is_anchor && lower == "href",
            archive,
            asset_paths,
            blocked_urls,
        )?;
        return Some((lower, safe));
    }
    Some((name.to_string(), val.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_scripts_handlers_svg_scripts_and_blocks_egress() {
        let html = r#"
        <!doctype html>
        <html>
        <head>
            <title>Test App</title>
            <link rel="stylesheet" href="softn:ui.css">
            <style>:host { background: red } body { background: url(https://evil.test/x.png); }</style>
        </head>
        <body>
            <div onclick="steal()" class="box">Hello</div>
            <iframe src="https://evil.test"></iframe>
            <svg><svg:script>alert(1)</svg:script><circle cx="5" cy="5" r="4"/></svg>
            <img src="https://evil.test/pixel.gif">
            <a href="javascript:alert(1)">Bad</a>
            <script type="module">console.log("runs in worker")</script>
        </body>
        </html>"#;
        let policy = EgressPolicy::default();
        let prep = prepare_html_document(html, "index.html", &policy, None);
        assert_eq!(prep.title, "Test App");
        assert!(prep.uses_softn_ui_css);
        assert_eq!(prep.scripts.len(), 1);
        assert_eq!(prep.scripts[0].kind, "module");
        assert!(prep.styles[0].contains("about:blank"));
        assert!(!prep.styles[0].contains(":host {"));
        // Verify no iframe or script survived into body_children
        let serialized = serde_json::to_string(&prep.body_children).unwrap();
        assert!(!serialized.contains("iframe"));
        assert!(!serialized.contains("javascript:"));
        assert!(!serialized.contains("pixel.gif"));
        // onclick was moved to handlers, not attrs
        let div = &prep.body_children[0];
        assert!(!div.attrs.contains_key("onclick"));
        assert_eq!(div.handlers.get("click").map(String::as_str), Some("steal()"));
    }

    #[test]
    fn validates_dom_ops_against_svg_script_and_onclick() {
        let policy = EgressPolicy::default();
        let ops = vec![
            serde_json::json!(["e", 10, "svg:script", {}, "svg"]),
            serde_json::json!(["e", 11, "div", { "onclick": "alert(1)", "class": "ok" }]),
            serde_json::json!(["a", 11, "href", "javascript:alert(2)"]),
            serde_json::json!(["a", 11, "href", "java\tscript:alert(3)", true]),
            serde_json::json!(["a", 11, "href", "\u{0001}javascript:alert(4)", true]),
            serde_json::json!(["e", 12, "img", { "src": "data:image/svg+xml,<svg onbegin=alert(1)/>" }]),
            serde_json::json!(["e", 13, "img", { "src": "data:image/svg+xml,<svg style='background:u\\72l(https:\\2f\\2f evil.test/x)'/>" }]),
            serde_json::json!(["e", 14, "img", { "src": "data:image/svg+xml;utf8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%3E%3Crect%20width%3D%224%22%20height%3D%224%22%2F%3E%3C%2Fsvg%3E" }]),
            serde_json::json!(["e", 15, "img", { "src": "data:image/svg+xml;charset=utf-16,%3Csvg%2F%3E" }]),
            serde_json::json!(["e", 16, "use", { "href": "https://evil.test/s.svg#x" }, "svg"]),
            serde_json::json!(["e", 17, "use", { "href": "#local-icon" }, "svg"]),
        ];
        let safe = validate_dom_ops(&ops, "index.html", &policy, None);
        assert_eq!(safe.len(), 7);
        assert_eq!(safe[0][2], "div");
        assert!(safe[0][3].get("onclick").is_none());
        assert_eq!(safe[0][3]["class"], "ok");
        assert_eq!(safe[1][2], "img");
        assert!(safe[1][3].get("src").is_none());
        assert_eq!(safe[2][2], "img");
        assert!(safe[2][3].get("src").is_none());
        assert_eq!(safe[3][2], "img");
        assert!(safe[3][3].get("src").is_some());
        assert_eq!(safe[4][2], "img");
        assert!(safe[4][3].get("src").is_none());
        assert_eq!(safe[5][2], "use");
        assert!(safe[5][3].get("href").is_none());
        assert_eq!(safe[6][2], "use");
        assert_eq!(safe[6][3]["href"], "#local-icon");
    }

    #[test]
    fn sanitizes_namespaced_svg_style_and_use_and_preserves_rm_tracking() {
        let html = r##"
            <div>
                <svg>
                    <svg:style>@import url("https://evil.test/x.css"); :host { color: red; }</svg:style>
                    <svg:use href="https://evil.test/icons.svg#a" />
                    <svg:use href="#local-ok" />
                </svg>
            </div>
        "##;
        let policy = EgressPolicy::default();
        let prep = prepare_html_document(html, "index.html", &policy, None);
        let serialized = serde_json::to_string(&prep.body_children).unwrap();
        assert!(!serialized.contains("\"style\""), "raw style node leaked: {serialized}");
        assert!(!serialized.contains("evil.test"), "external svg:use leaked: {serialized}");
        assert!(serialized.contains("#local-ok"), "local fragment svg:use missing: {serialized}");
        assert!(!prep.styles.is_empty(), "svg:style should be sanitized into styles");
        assert!(!prep.styles[0].contains("evil.test"));
        assert!(!prep.styles[0].contains(":host {"));

        // Stateful validator keeps `<style>` tracked even across `rm`
        let mut state = DomValidatorState::default();
        let ops = vec![
            serde_json::json!(["e", 5, "STYLE", {}, "svg"]),
            serde_json::json!(["rm", 5]),
            serde_json::json!(["t", 5, "@import url(https://evil.test);"]),
            serde_json::json!(["c", 5, [6]]),
        ];
        let safe = validate_dom_ops_stateful(&ops, "index.html", &policy, None, &mut state);
        assert_eq!(safe.len(), 2, "t and c ops on detached style must still be blocked: {safe:?}");
    }
}
