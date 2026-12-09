//! Lexical ES Module Linker & Specifier Resolver for SoftN Container Workers.
//!
//! Transforms standard ES module syntax (`import`, `export`, `import()`, `import.meta`)
//! into async factory functions registered on `globalThis.__softnModules`, safely skipping
//! strings, template literals, comments, and regex literals (including minified Vite chunks).

use crate::archive::resolve_vfs_path;
use crate::VIRTUAL_ORIGIN;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum ResolvedSpecifier {
    Vfs { path: String, url: String },
    Builtin { name: String, url: String },
    Vendor { name: String, url: String },
    Remote { url: String },
    Rejected { reason: String },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TransformedModule {
    pub code: String,
    pub dependencies: Vec<String>,
    pub has_dynamic_import: bool,
}

const DEFAULT_VENDOR_MAP: &[(&str, &str)] = &[
    ("three", "softn-vendor:three"),
    ("three/addons/", "softn-vendor:three/addons/"),
    ("marked", "softn-vendor:marked"),
    ("htm", "softn-vendor:htm"),
    ("preact", "softn-vendor:preact"),
    ("preact/hooks", "softn-vendor:preact/hooks"),
    ("preact/jsx-runtime", "softn-vendor:preact/jsx-runtime"),
    ("preact/jsx-dev-runtime", "softn-vendor:preact/jsx-dev-runtime"),
    ("react", "softn-vendor:react"),
    ("react-dom", "softn-vendor:react-dom"),
    ("react-dom/client", "softn-vendor:react-dom/client"),
    ("react/jsx-runtime", "softn-vendor:react/jsx-runtime"),
    ("react/jsx-dev-runtime", "softn-vendor:react/jsx-dev-runtime"),
    ("vue", "softn-vendor:vue"),
];

pub fn safe_vendor_name(name: &str) -> bool {
    if name.is_empty() || name.len() > 200 {
        return false;
    }
    name.split('/').all(|seg| {
        let b = seg.as_bytes();
        !b.is_empty()
            && (b[0].is_ascii_alphanumeric() || b[0] == b'@')
            && b.iter()
                .all(|&c| c.is_ascii_alphanumeric() || matches!(c, b'.' | b'_' | b'@' | b'-'))
    })
}

pub fn resolve_module_specifier<F>(
    specifier: &str,
    importer_path: &str,
    import_map: &BTreeMap<String, String>,
    has_vfs_file: F,
) -> ResolvedSpecifier
where
    F: Fn(&str) -> bool,
{
    let raw = specifier.trim();

    // 1. User import map (exact or longest prefix)
    let mut mapped = import_map.get(raw).cloned();
    if mapped.is_none() {
        let mut best_len = 0usize;
        for (prefix, target) in import_map {
            if prefix.ends_with('/') && raw.starts_with(prefix) && prefix.len() > best_len {
                best_len = prefix.len();
                mapped = Some(format!("{target}{}", &raw[prefix.len()..]));
            }
        }
    }

    // 2. Built-in vendor catalog
    if mapped.is_none() {
        for &(k, v) in DEFAULT_VENDOR_MAP {
            if k == raw {
                mapped = Some(v.to_string());
                break;
            }
        }
    }
    if mapped.is_none() {
        let mut best_len = 0usize;
        for &(prefix, target) in DEFAULT_VENDOR_MAP {
            if prefix.ends_with('/') && raw.starts_with(prefix) && prefix.len() > best_len {
                best_len = prefix.len();
                mapped = Some(format!("{target}{}", &raw[prefix.len()..]));
            }
        }
    }

    let effective = mapped.as_deref().unwrap_or(raw);

    if let Some(name) = effective.strip_prefix("softn:") {
        if !safe_vendor_name(name) {
            return ResolvedSpecifier::Rejected {
                reason: format!("Invalid builtin specifier: {effective}"),
            };
        }
        return ResolvedSpecifier::Builtin {
            name: name.to_string(),
            url: effective.to_string(),
        };
    }
    if let Some(name) = effective.strip_prefix("softn-vendor:") {
        if !safe_vendor_name(name) {
            return ResolvedSpecifier::Rejected {
                reason: format!("Invalid vendor specifier: {effective}"),
            };
        }
        return ResolvedSpecifier::Vendor {
            name: name.to_string(),
            url: effective.to_string(),
        };
    }

    let is_vfs_like = effective.starts_with("./")
        || effective.starts_with("../")
        || effective.starts_with('/')
        || effective.starts_with(&format!("{VIRTUAL_ORIGIN}/"));

    if is_vfs_like {
        if let Some(mut candidate) = resolve_vfs_path(effective, importer_path) {
            if !has_vfs_file(&candidate) {
                for ext in &[".js", ".mjs", ".ts", ".tsx", ".jsx", ".vue", "/index.js", "/index.ts"] {
                    let probe = format!("{candidate}{ext}");
                    if has_vfs_file(&probe) {
                        candidate = probe;
                        break;
                    }
                }
            }
            return ResolvedSpecifier::Vfs {
                url: format!("{VIRTUAL_ORIGIN}/{candidate}"),
                path: candidate,
            };
        }
        return ResolvedSpecifier::Rejected {
            reason: format!("Invalid or escaping VFS module path: {effective}"),
        };
    }

    if effective.starts_with("http://") || effective.starts_with("https://") {
        return ResolvedSpecifier::Remote {
            url: effective.to_string(),
        };
    }

    // Reject unknown URI schemes (javascript:, data:, blob:, file:, etc.) and unsafe vendor names.
    if effective.contains(':') || !safe_vendor_name(effective) {
        return ResolvedSpecifier::Rejected {
            reason: format!("Unsupported or unsafe module specifier: {effective}"),
        };
    }

    // Bare fallback to vendor catalog
    ResolvedSpecifier::Vendor {
        name: effective.to_string(),
        url: format!("softn-vendor:{effective}"),
    }
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b'$' || b >= 0x80
}

fn is_ident_part(b: u8) -> bool {
    is_ident_start(b) || b.is_ascii_digit()
}

fn skip_ws_and_comments(src: &[u8], mut i: usize) -> usize {
    while i < src.len() {
        if src[i].is_ascii_whitespace() {
            i += 1;
        } else if i + 1 < src.len() && src[i] == b'/' && src[i + 1] == b'/' {
            i += 2;
            while i < src.len() && src[i] != b'\n' {
                i += 1;
            }
        } else if i + 1 < src.len() && src[i] == b'/' && src[i + 1] == b'*' {
            i += 2;
            while i + 1 < src.len() && !(src[i] == b'*' && src[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(src.len());
        } else {
            break;
        }
    }
    i
}

fn read_js_string(src: &[u8], start: usize) -> Option<(String, usize)> {
    let quote = *src.get(start)?;
    if quote != b'\'' && quote != b'"' {
        return None;
    }
    let mut i = start + 1;
    let mut out = String::new();
    while i < src.len() {
        let b = src[i];
        if b == b'\\' && i + 1 < src.len() {
            let escaped = std::str::from_utf8(&src[i + 1..]).ok()?.chars().next()?;
            out.push(escaped);
            i += 1 + escaped.len_utf8();
        } else if b == quote {
            return Some((out, i + 1));
        } else {
            let ch = std::str::from_utf8(&src[i..]).ok()?.chars().next()?;
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    None
}

fn can_precede_regex(prev_tok: &str) -> bool {
    matches!(
        prev_tok,
        "" | "("
            | "["
            | "{"
            | ","
            | ";"
            | ":"
            | "="
            | "!"
            | "?"
            | "&"
            | "|"
            | "^"
            | "~"
            | "+"
            | "-"
            | "*"
            | "/"
            | "%"
            | "<"
            | ">"
            | "return"
            | "throw"
            | "case"
            | "in"
            | "of"
            | "typeof"
            | "void"
            | "delete"
            | "new"
            | "else"
            | "do"
            | "yield"
            | "await"
    )
}

fn skip_regex_literal(src: &[u8], start: usize) -> Option<usize> {
    if src.get(start) != Some(&b'/') {
        return None;
    }
    let next = *src.get(start + 1)?;
    if next == b'/' || next == b'*' || next == b'\n' || next == b'\r' {
        return None;
    }
    let mut i = start + 1;
    let mut in_class = false;
    while i < src.len() {
        let b = src[i];
        if b == b'\n' || b == b'\r' {
            return None;
        }
        if b == b'\\' {
            if i + 1 >= src.len() {
                return None;
            }
            let ch = std::str::from_utf8(&src[i + 1..]).ok()?.chars().next()?;
            i += 1 + ch.len_utf8();
            continue;
        }
        if b == b'[' {
            in_class = true;
        } else if b == b']' && in_class {
            in_class = false;
        } else if b == b'/' && !in_class {
            i += 1;
            while i < src.len() && src[i].is_ascii_alphabetic() {
                i += 1;
            }
            return Some(i);
        }
        i += 1;
    }
    None
}

fn skip_template_literal(src: &[u8], i: usize) -> usize {
    skip_template_literal_depth(src, i, 0)
}

fn skip_template_literal_depth(src: &[u8], mut i: usize, tpl_depth: usize) -> usize {
    if tpl_depth >= 64 {
        return src.len();
    }
    i += 1; // opening `
    while i < src.len() {
        if src[i] == b'\\' {
            i = (i + 2).min(src.len());
        } else if src[i] == b'`' {
            return i + 1;
        } else if src[i] == b'$' && src.get(i + 1) == Some(&b'{') {
            i += 2;
            let mut depth = 1usize;
            while i < src.len() && depth > 0 {
                match src[i] {
                    b'{' => {
                        depth += 1;
                        i += 1;
                    }
                    b'}' => {
                        depth -= 1;
                        i += 1;
                    }
                    b'\'' | b'"' => {
                        if let Some((_, end)) = read_js_string(src, i) {
                            i = end;
                        } else {
                            i += 1;
                        }
                    }
                    b'/' if src.get(i + 1) == Some(&b'/') => {
                        while i < src.len() && src[i] != b'\n' {
                            i += 1;
                        }
                    }
                    b'/' if src.get(i + 1) == Some(&b'*') => {
                        i += 2;
                        while i + 1 < src.len() && !(src[i] == b'*' && src[i + 1] == b'/') {
                            i += 1;
                        }
                        i = (i + 2).min(src.len());
                    }
                    b'`' => i = skip_template_literal_depth(src, i, tpl_depth + 1),
                    _ => i += 1,
                }
            }
        } else {
            i += 1;
        }
    }
    i
}

fn read_ident(src: &[u8], start: usize) -> Option<(&str, usize)> {
    if start >= src.len() || !is_ident_start(src[start]) {
        return None;
    }
    let mut i = start + 1;
    while i < src.len() && is_ident_part(src[i]) {
        i += 1;
    }
    std::str::from_utf8(&src[start..i]).ok().map(|s| (s, i))
}

fn parse_named_list(clause: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    for item in clause.split(',') {
        let trimmed = item.trim();
        if trimmed.is_empty() {
            continue;
        }
        // Strip leading `type ` in TypeScript `import { type Foo as Bar }`
        let trimmed = trimmed.strip_prefix("type ").unwrap_or(trimmed).trim();
        if let Some((left, right)) = trimmed.split_once(" as ") {
            out.push((left.trim().to_string(), right.trim().to_string()));
        } else {
            out.push((trimmed.to_string(), trimmed.to_string()));
        }
    }
    out
}

const MAX_PATTERN_DEPTH: usize = 64;

fn collect_pattern_bindings(bytes: &[u8], start: usize, end_limit: usize, out: &mut Vec<String>) -> usize {
    collect_pattern_bindings_inner(bytes, start, end_limit, out, 0)
}

fn collect_pattern_bindings_inner(
    bytes: &[u8],
    start: usize,
    end_limit: usize,
    out: &mut Vec<String>,
    depth: usize,
) -> usize {
    let mut i = skip_ws_and_comments(bytes, start);
    if i >= end_limit || depth >= MAX_PATTERN_DEPTH {
        return i;
    }
    let b = bytes[i];
    if is_ident_start(b) {
        if let Some((ident, ident_end)) = read_ident(bytes, i) {
            if !out.iter().any(|n| n == ident) {
                out.push(ident.to_string());
            }
            return ident_end;
        }
    } else if b == b'{' {
        i += 1;
        while i < end_limit {
            i = skip_ws_and_comments(bytes, i);
            if i >= end_limit {
                break;
            }
            if bytes[i] == b'}' {
                return i + 1;
            }
            if bytes[i] == b',' {
                i += 1;
                continue;
            }
            if bytes[i] == b'.' && bytes.get(i + 1) == Some(&b'.') && bytes.get(i + 2) == Some(&b'.') {
                let next = collect_pattern_bindings_inner(bytes, i + 3, end_limit, out, depth + 1);
                i = if next <= i + 3 { (i + 3).min(end_limit) } else { next };
                continue;
            }
            // Skip computed key `[expr]` or string key or ident key
            let mut key_ident: Option<String> = None;
            if bytes[i] == b'[' {
                let mut depth = 1usize;
                i += 1;
                while i < end_limit && depth > 0 {
                    match bytes[i] {
                        b'[' => depth += 1,
                        b']' => depth -= 1,
                        _ => {}
                    }
                    i += 1;
                }
            } else if bytes[i] == b'"' || bytes[i] == b'\'' {
                if let Some((_, send)) = read_js_string(bytes, i) {
                    i = send;
                } else {
                    break;
                }
            } else if let Some((k, kend)) = read_ident(bytes, i) {
                key_ident = Some(k.to_string());
                i = kend;
            } else {
                i += 1;
                continue;
            }
            i = skip_ws_and_comments(bytes, i);
            if i < end_limit && bytes[i] == b':' {
                let next = collect_pattern_bindings_inner(bytes, i + 1, end_limit, out, depth + 1);
                i = if next <= i + 1 { (i + 1).min(end_limit) } else { next };
            } else if let Some(k) = key_ident {
                if !out.iter().any(|n| n == &k) {
                    out.push(k);
                }
            }
            // Skip optional `= defaultExpr` until `,` or `}` at depth 0
            i = skip_ws_and_comments(bytes, i);
            if i < end_limit && bytes[i] == b'=' {
                i += 1;
                let (mut dp, mut db, mut dk) = (0usize, 0usize, 0usize);
                while i < end_limit {
                    match bytes[i] {
                        b',' | b'}' if dp == 0 && db == 0 && dk == 0 => break,
                        b'(' => dp += 1,
                        b')' => dp = dp.saturating_sub(1),
                        b'{' => db += 1,
                        b'}' => db = db.saturating_sub(1),
                        b'[' => dk += 1,
                        b']' => dk = dk.saturating_sub(1),
                        b'"' | b'\'' => {
                            if let Some((_, send)) = read_js_string(bytes, i) {
                                i = send;
                                continue;
                            }
                        }
                        b'`' => {
                            i = skip_template_literal(bytes, i);
                            continue;
                        }
                        _ => {}
                    }
                    i += 1;
                }
            }
        }
        return i;
    } else if b == b'[' {
        i += 1;
        while i < end_limit {
            i = skip_ws_and_comments(bytes, i);
            if i >= end_limit {
                break;
            }
            if bytes[i] == b']' {
                return i + 1;
            }
            if bytes[i] == b',' {
                i += 1;
                continue;
            }
            let prev_i = i;
            if bytes[i] == b'.' && bytes.get(i + 1) == Some(&b'.') && bytes.get(i + 2) == Some(&b'.') {
                i += 3;
            }
            let next = collect_pattern_bindings_inner(bytes, i, end_limit, out, depth + 1);
            if next == i {
                if i == prev_i {
                    i += 1;
                }
                continue;
            }
            i = next;
            i = skip_ws_and_comments(bytes, i);
            if i < end_limit && bytes[i] == b'=' {
                i += 1;
                let (mut dp, mut db, mut dk) = (0usize, 0usize, 0usize);
                while i < end_limit {
                    match bytes[i] {
                        b',' | b']' if dp == 0 && db == 0 && dk == 0 => break,
                        b'(' => dp += 1,
                        b')' => dp = dp.saturating_sub(1),
                        b'{' => db += 1,
                        b'}' => db = db.saturating_sub(1),
                        b'[' => dk += 1,
                        b']' => dk = dk.saturating_sub(1),
                        b'"' | b'\'' => {
                            if let Some((_, send)) = read_js_string(bytes, i) {
                                i = send;
                                continue;
                            }
                        }
                        b'`' => {
                            i = skip_template_literal(bytes, i);
                            continue;
                        }
                        _ => {}
                    }
                    i += 1;
                }
            }
        }
        return i;
    }
    i
}

fn collect_var_decl_bindings(bytes: &[u8], start: usize) -> Vec<String> {
    let mut names = Vec::new();
    let mut i = start;
    let len = bytes.len();
    loop {
        i = collect_pattern_bindings(bytes, i, len, &mut names);
        // Advance past optional `= initExpr` to `,` or `;` / newline at depth 0
        let (mut dp, mut db, mut dk) = (0usize, 0usize, 0usize);
        let mut saw_eq = false;
        while i < len {
            let b = bytes[i];
            if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
                while i < len && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
                i += 2;
                while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                    i += 1;
                }
                i = (i + 2).min(len);
                continue;
            }
            if b == b'"' || b == b'\'' {
                if let Some((_, send)) = read_js_string(bytes, i) {
                    i = send;
                    continue;
                }
            }
            if b == b'`' {
                i = skip_template_literal(bytes, i);
                continue;
            }
            if dp == 0 && db == 0 && dk == 0 {
                if b == b',' {
                    i += 1;
                    break;
                }
                if b == b';' {
                    return names;
                }
                if b == b'\n' && !saw_eq {
                    return names;
                }
                if b == b'=' {
                    saw_eq = true;
                }
                // Newline after initializer ends declaration unless next non-ws token is a continuation operator
                if b == b'\n' && saw_eq {
                    let next = skip_ws_and_comments(bytes, i + 1);
                    let continues = matches!(
                        bytes.get(next),
                        Some(b'.' | b'?' | b':' | b'+' | b'-' | b'*' | b'/' | b'&' | b'|' | b',')
                    );
                    if !continues {
                        return names;
                    }
                }
            }
            match b {
                b'(' => dp += 1,
                b')' => dp = dp.saturating_sub(1),
                b'{' => db += 1,
                b'}' => db = db.saturating_sub(1),
                b'[' => dk += 1,
                b']' => dk = dk.saturating_sub(1),
                _ => {}
            }
            i += 1;
        }
        if i >= len {
            break;
        }
    }
    names
}

/// Transform an ES module into a `__softnRegisterModule` factory body.
///
/// The emitted body assumes parameters `(__require, __exports, __meta, __importDynamic)` are in scope.
pub fn transform_es_module(source: &str, module_url: &str) -> TransformedModule {
    let bytes = source.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(source.len() + 256);
    let mut deps: Vec<String> = Vec::new();
    let mut has_dynamic_import = false;
    let mut brace_depth: usize = 0;
    let mut dep_counter: usize = 0;
    let mut deferred_exports: Vec<(String, String)> = Vec::new();
    let mut prev_tok = String::new();
    let mut i = 0;

    let add_dep = |spec: &str, deps: &mut Vec<String>| {
        if !deps.iter().any(|d| d == spec) {
            deps.push(spec.to_string());
        }
    };

    while i < len {
        let b = bytes[i];

        // Preserve comments
        if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            let start = i;
            i += 2;
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            out.push_str(&source[start..i]);
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            let start = i;
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            out.push_str(&source[start..i]);
            continue;
        }

        // Preserve regex literals so quotes/braces inside `/.../` never corrupt lexing
        if b == b'/' && can_precede_regex(&prev_tok) {
            if let Some(end) = skip_regex_literal(bytes, i) {
                out.push_str(&source[i..end]);
                prev_tok = "regex".into();
                i = end;
                continue;
            }
        }

        // Preserve string literals
        if b == b'\'' || b == b'"' {
            let start = i;
            if let Some((_, end)) = read_js_string(bytes, i) {
                out.push_str(&source[start..end]);
                prev_tok = "str".into();
                i = end;
                continue;
            }
        }

        // Preserve template literals
        if b == b'`' {
            let start = i;
            let end = skip_template_literal(bytes, i);
            out.push_str(&source[start..end]);
            prev_tok = "tpl".into();
            i = end;
            continue;
        }

        if b == b'{' {
            brace_depth += 1;
            out.push('{');
            prev_tok = "{".into();
            i += 1;
            continue;
        }
        if b == b'}' {
            brace_depth = brace_depth.saturating_sub(1);
            out.push('}');
            prev_tok = "}".into();
            i += 1;
            continue;
        }

        // Identifiers (`import`, `export`)
        if is_ident_start(b) {
            let prev_is_dot = i > 0 && bytes[i - 1] == b'.';
            if let Some((word, word_end)) = read_ident(bytes, i) {
                if !prev_is_dot && word == "import" {
                    let next = skip_ws_and_comments(bytes, word_end);

                    // `import.meta`
                    if bytes.get(next) == Some(&b'.') {
                        let after_dot = skip_ws_and_comments(bytes, next + 1);
                        if let Some(("meta", meta_end)) = read_ident(bytes, after_dot) {
                            out.push_str("__meta");
                            i = meta_end;
                            continue;
                        }
                    }

                    // Dynamic `import(...)` — skip class/object method definitions like `import(data) { ... }`
                    if bytes.get(next) == Some(&b'(') {
                        let is_method_def = {
                            let mut p = next + 1;
                            let mut pdepth = 1usize;
                            while p < bytes.len() && pdepth > 0 {
                                match bytes[p] {
                                    b'(' => pdepth += 1,
                                    b')' => pdepth -= 1,
                                    b'"' | b'\'' | b'`' => {
                                        let q = bytes[p];
                                        p += 1;
                                        while p < bytes.len() {
                                            if bytes[p] == b'\\' {
                                                p = (p + 2).min(bytes.len());
                                            } else if bytes[p] == q {
                                                break;
                                            } else {
                                                p += 1;
                                            }
                                        }
                                    }
                                    _ => {}
                                }
                                p += 1;
                            }
                            let after_rparen = skip_ws_and_comments(bytes, p);
                            bytes.get(after_rparen) == Some(&b'{')
                                && matches!(
                                    prev_tok.as_str(),
                                    "" | "{" | "}" | ";" | "," | "async" | "static" | "get" | "set" | "*"
                                )
                        };
                        if !is_method_def {
                            has_dynamic_import = true;
                            out.push_str("__importDynamic(");
                            i = next + 1;
                            continue;
                        }
                    }

                    // Top-level static `import ...`
                    if brace_depth == 0 {
                        if let Some((spec, spec_end)) = read_js_string(bytes, next) {
                            // Side-effect `import "mod";`
                            add_dep(&spec, &mut deps);
                            let semi = skip_ws_and_comments(bytes, spec_end);
                            i = if bytes.get(semi) == Some(&b';') {
                                semi + 1
                            } else {
                                spec_end
                            };
                            out.push_str(&format!(
                                "await __require({});",
                                serde_json::to_string(&spec).unwrap()
                            ));
                            continue;
                        }

                        // Skip TypeScript `import type ...` (but NOT `import type from './x'` or `import type, { a } from './x'`).
                        let is_type_only = read_ident(bytes, next).is_some_and(|(w, after)| {
                            if w != "type" {
                                return false;
                            }
                            let next_tok = skip_ws_and_comments(bytes, after);
                            if bytes.get(next_tok) == Some(&b',') {
                                return false;
                            }
                            if let Some((kw, kw_after)) = read_ident(bytes, next_tok) {
                                if kw == "from" {
                                    let after_from = skip_ws_and_comments(bytes, kw_after);
                                    if matches!(bytes.get(after_from), Some(b'"' | b'\'')) {
                                        return false;
                                    }
                                }
                            }
                            true
                        });

                        // Scan to `from "spec"`
                        if let Some((clause, spec, stmt_end)) = scan_import_from(source, next) {
                            i = stmt_end;
                            if is_type_only {
                                continue;
                            }
                            add_dep(&spec, &mut deps);
                            let tmp = format!("__m{dep_counter}");
                            dep_counter += 1;
                            out.push_str(&emit_import_bindings(
                                &tmp,
                                clause.trim(),
                                &spec,
                            ));
                            continue;
                        }
                    }
                } else if !prev_is_dot && brace_depth == 0 && word == "export" {
                    let next = skip_ws_and_comments(bytes, word_end);

                    // `export default ...`
                    if let Some(("default", after_def)) = read_ident(bytes, next) {
                        let body_start = skip_ws_and_comments(bytes, after_def);
                        // Preserve local binding for `export default [async] function Name` / `export default class Name`
                        if let Some((first_kw, first_end)) = read_ident(bytes, body_start) {
                            let mut decl_name_pos: Option<usize> = None;
                            if first_kw == "async" {
                                let p = skip_ws_and_comments(bytes, first_end);
                                if let Some(("function", fn_end)) = read_ident(bytes, p) {
                                    let mut np = skip_ws_and_comments(bytes, fn_end);
                                    if bytes.get(np) == Some(&b'*') {
                                        np = skip_ws_and_comments(bytes, np + 1);
                                    }
                                    decl_name_pos = Some(np);
                                }
                            } else if first_kw == "function" {
                                let mut np = skip_ws_and_comments(bytes, first_end);
                                if bytes.get(np) == Some(&b'*') {
                                    np = skip_ws_and_comments(bytes, np + 1);
                                }
                                decl_name_pos = Some(np);
                            } else if first_kw == "class" {
                                decl_name_pos = Some(skip_ws_and_comments(bytes, first_end));
                            }
                            if let Some(np) = decl_name_pos {
                                if let Some((local_name, _)) = read_ident(bytes, np) {
                                    if !matches!(local_name, "extends") {
                                        out.push_str(&source[body_start..np]);
                                        if !deferred_exports.iter().any(|(exp, _)| exp == "default") {
                                            deferred_exports.push(("default".to_string(), local_name.to_string()));
                                        }
                                        prev_tok = first_kw.to_string();
                                        i = np;
                                        continue;
                                    }
                                }
                            }
                        }
                        out.push_str("__exports.default = ");
                        i = body_start;
                        continue;
                    }

                    // `export * from "mod"` or `export * as ns from "mod"`
                    if bytes.get(next) == Some(&b'*') {
                        if let Some((clause, spec, stmt_end)) = scan_import_from(source, next) {
                            add_dep(&spec, &mut deps);
                            let tmp = format!("__m{dep_counter}");
                            dep_counter += 1;
                            let trimmed = clause.trim();
                            if let Some(ns_part) = trimmed.strip_prefix('*').map(str::trim) {
                                if let Some(ns_name) = ns_part.strip_prefix("as ").map(str::trim) {
                                    out.push_str(&format!(
                                        "const {tmp} = await __require({}); __exports[{ns}] = {tmp};",
                                        serde_json::to_string(&spec).unwrap(),
                                        ns = serde_json::to_string(ns_name).unwrap()
                                    ));
                                } else {
                                    out.push_str(&format!(
                                        "const {tmp} = await __require({}); for (const __k in {tmp}) if (__k !== 'default') __exports[__k] = {tmp}[__k];",
                                        serde_json::to_string(&spec).unwrap()
                                    ));
                                }
                            }
                            i = stmt_end;
                            continue;
                        }
                    }

                    // `export { a, b as c } [from "mod"]`
                    if bytes.get(next) == Some(&b'{') {
                        if let Some(close_brace) = source[next..].find('}') {
                            let list_str = &source[next + 1..next + close_brace];
                            let after_brace = skip_ws_and_comments(bytes, next + close_brace + 1);
                            let pairs = parse_named_list(list_str);
                            if let Some(("from", after_from)) = read_ident(bytes, after_brace) {
                                let str_pos = skip_ws_and_comments(bytes, after_from);
                                if let Some((spec, spec_end)) = read_js_string(bytes, str_pos) {
                                    add_dep(&spec, &mut deps);
                                    let tmp = format!("__m{dep_counter}");
                                    dep_counter += 1;
                                    out.push_str(&format!(
                                        "const {tmp} = await __require({});",
                                        serde_json::to_string(&spec).unwrap()
                                    ));
                                    for (orig, alias) in pairs {
                                        out.push_str(&format!(
                                            " __exports[{}] = {tmp}[{}];",
                                            serde_json::to_string(&alias).unwrap(),
                                            serde_json::to_string(&orig).unwrap()
                                        ));
                                    }
                                    let semi = skip_ws_and_comments(bytes, spec_end);
                                    i = if bytes.get(semi) == Some(&b';') {
                                        semi + 1
                                    } else {
                                        spec_end
                                    };
                                    continue;
                                }
                            } else {
                                for (orig, alias) in pairs {
                                    out.push_str(&format!(
                                        "__exports[{}] = {orig}; ",
                                        serde_json::to_string(&alias).unwrap()
                                    ));
                                }
                                let semi = after_brace;
                                i = if bytes.get(semi) == Some(&b';') {
                                    semi + 1
                                } else {
                                    after_brace
                                };
                                continue;
                            }
                        }
                    }

                    // `export type ...` / `export interface ...` -> strip `export` keyword only (TS engine handles type/interface)
                    if let Some((decl_kw, decl_end)) = read_ident(bytes, next) {
                        if matches!(decl_kw, "type" | "interface") {
                            i = next;
                            continue;
                        }
                        if matches!(decl_kw, "const" | "let" | "var") {
                            let name_pos = skip_ws_and_comments(bytes, decl_end);
                            let bindings = collect_var_decl_bindings(bytes, name_pos);
                            if !bindings.is_empty() {
                                out.push_str(&source[next..name_pos]);
                                for bname in bindings {
                                    if !deferred_exports.iter().any(|(exp, _)| exp == &bname) {
                                        deferred_exports.push((bname.clone(), bname));
                                    }
                                }
                                prev_tok = decl_kw.to_string();
                                i = name_pos;
                                continue;
                            }
                        }
                        if matches!(decl_kw, "async" | "function" | "class") {
                            let mut name_pos = skip_ws_and_comments(bytes, decl_end);
                            if decl_kw == "async" {
                                if let Some(("function", fn_end)) = read_ident(bytes, name_pos) {
                                    name_pos = skip_ws_and_comments(bytes, fn_end);
                                }
                            }
                            if bytes.get(name_pos) == Some(&b'*') {
                                name_pos = skip_ws_and_comments(bytes, name_pos + 1);
                            }
                            if let Some((decl_name, _)) = read_ident(bytes, name_pos) {
                                // Emit declaration directly and schedule export binding out-of-band (never in-band comment sentinel!)
                                out.push_str(&source[next..name_pos]);
                                if !deferred_exports.iter().any(|(exp, _)| exp == decl_name) {
                                    deferred_exports.push((decl_name.to_string(), decl_name.to_string()));
                                }
                                prev_tok = decl_kw.to_string();
                                i = name_pos;
                                continue;
                            }
                        }
                    }
                }

                out.push_str(word);
                prev_tok = word.to_string();
                i = word_end;
                continue;
            }
        }

        let ch = source[i..].chars().next().unwrap();
        out.push(ch);
        if !ch.is_whitespace() {
            prev_tok = ch.to_string();
        }
        i += ch.len_utf8();
    }

    // Attach deferred live getters for `export const/let/function/class` and named `export default function/class` at module end
    let mut deferred_getters = String::new();
    for (export_name, local_name) in &deferred_exports {
        deferred_getters.push_str(&format!(
            "try {{ Object.defineProperty(__exports, {}, {{ enumerable: true, configurable: true, get: function() {{ return {local_name}; }} }}); }} catch(_) {{}}\n",
            serde_json::to_string(export_name).unwrap()
        ));
    }

    let safe_comment_url = module_url
        .replace("*/", "*\\/")
        .replace(['\r', '\n'], " ");
    let wrapped = format!(
        "/* module: {safe_comment_url} */\n{out}\n{deferred_getters}"
    );

    TransformedModule {
        code: wrapped,
        dependencies: deps,
        has_dynamic_import,
    }
}

fn scan_import_from(source: &str, start: usize) -> Option<(String, String, usize)> {
    let bytes = source.as_bytes();
    let mut i = start;
    let mut brace = 0usize;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'{' {
            brace += 1;
            i += 1;
        } else if b == b'}' {
            brace = brace.saturating_sub(1);
            i += 1;
        } else if b == b'\'' || b == b'"' {
            if let Some((_, end)) = read_js_string(bytes, i) {
                i = end;
            } else {
                return None;
            }
        } else if b == b';' || b == b'\n' && brace == 0 && source[start..i].contains(" from ") {
            return None;
        } else if brace == 0 && is_ident_start(b) {
            if let Some((w, w_end)) = read_ident(bytes, i) {
                if w == "from" {
                    let str_pos = skip_ws_and_comments(bytes, w_end);
                    if let Some((spec, spec_end)) = read_js_string(bytes, str_pos) {
                        let clause = source[start..i].to_string();
                        let semi = skip_ws_and_comments(bytes, spec_end);
                        let end = if bytes.get(semi) == Some(&b';') {
                            semi + 1
                        } else {
                            spec_end
                        };
                        return Some((clause, spec, end));
                    }
                }
                i = w_end;
                continue;
            }
            i += 1;
        } else {
            i += 1;
        }
    }
    None
}

fn emit_import_bindings(tmp: &str, clause: &str, spec: &str) -> String {
    let mut out = format!(
        "const {tmp} = await __require({}); ",
        serde_json::to_string(spec).unwrap()
    );

    // `* as ns`
    if let Some(rest) = clause.strip_prefix('*') {
        let rest = rest.trim();
        if let Some(ns) = rest.strip_prefix("as ") {
            out.push_str(&format!("const {} = {tmp}; ", ns.trim()));
        }
        return out;
    }

    // `{ a, b as c }`
    if clause.starts_with('{') && clause.ends_with('}') {
        let inner = &clause[1..clause.len() - 1];
        for (orig, alias) in parse_named_list(inner) {
            out.push_str(&format!(
                "const {alias} = {tmp}[{}]; ",
                serde_json::to_string(&orig).unwrap()
            ));
        }
        return out;
    }

    // `DefaultName, { a, b }` or `DefaultName, * as ns` or `DefaultName`
    if let Some((def, rest)) = clause.split_once(',') {
        let def_name = def.trim();
        if !def_name.is_empty() {
            out.push_str(&format!(
                "const {def_name} = ('default' in {tmp} ? {tmp}.default : {tmp}); "
            ));
        }
        let rest = rest.trim();
        if let Some(ns_part) = rest.strip_prefix('*').map(str::trim) {
            if let Some(ns) = ns_part.strip_prefix("as ") {
                out.push_str(&format!("const {} = {tmp}; ", ns.trim()));
            }
        } else if rest.starts_with('{') && rest.ends_with('}') {
            for (orig, alias) in parse_named_list(&rest[1..rest.len() - 1]) {
                out.push_str(&format!(
                    "const {alias} = {tmp}[{}]; ",
                    serde_json::to_string(&orig).unwrap()
                ));
            }
        }
    } else if !clause.is_empty() {
        out.push_str(&format!(
            "const {clause} = ('default' in {tmp} ? {tmp}.default : {tmp}); "
        ));
    }

    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transforms_imports_exports_and_import_meta() {
        let src = r#"
            import { drawProgress as p } from "./chart.js";
            import htm from 'htm';
            const u = new URL('../data/a.json', import.meta.url);
            export function hello(x) { return p(x); }
            export default 42;
        "#;
        let res = transform_es_module(src, "https://app.softn.local/assets/main.js");
        assert_eq!(res.dependencies, vec!["./chart.js", "htm"]);
        assert!(res.code.contains("const p = __m0[\"drawProgress\"]"));
        assert!(res.code.contains("__meta.url"));
        assert!(res.code.contains("__exports.default = 42"));
        assert!(res.code.contains("Object.defineProperty(__exports, \"hello\""));
    }

    #[test]
    fn resolves_builtin_vendor_and_vfs() {
        let map = BTreeMap::new();
        assert_eq!(
            resolve_module_specifier("softn:db", "app.js", &map, |_| false),
            ResolvedSpecifier::Builtin {
                name: "db".into(),
                url: "softn:db".into()
            }
        );
        assert_eq!(
            resolve_module_specifier("three", "app.js", &map, |_| false),
            ResolvedSpecifier::Vendor {
                name: "three".into(),
                url: "softn-vendor:three".into()
            }
        );
        assert_eq!(
            resolve_module_specifier("./util", "src/app.js", &map, |p| p == "src/util.ts"),
            ResolvedSpecifier::Vfs {
                path: "src/util.ts".into(),
                url: "https://app.softn.local/src/util.ts".into()
            }
        );
        assert!(matches!(
            resolve_module_specifier("../../../etc/passwd", "src/app.js", &map, |_| false),
            ResolvedSpecifier::Rejected { .. }
        ));
        assert!(matches!(
            resolve_module_specifier("javascript:alert(1)", "app.js", &map, |_| false),
            ResolvedSpecifier::Rejected { .. }
        ));
    }

    #[test]
    fn handles_regex_multibyte_escapes_and_blocks_comment_injection() {
        let src = r#"
            const re = /['"`}]/g;
            const s = "\é/*__SOFTN_EXP:alert(1)*/";
            export const ok = 1;
        "#;
        let res = transform_es_module(src, "https://app.softn.local/a*/alert(1)//b.js");
        assert!(!res.code.contains("return alert(1)"));
        assert!(!res.code.contains("/* module: https://app.softn.local/a*/alert(1)"));
        assert!(res.code.contains("Object.defineProperty(__exports, \"ok\""));
    }

    #[test]
    fn preserves_import_method_named_default_and_multi_or_destructured_exports() {
        let src = r#"
            class Store {
                import(data) { return data; }
            }
            export default function App() { return 1; }
            App.displayName = 'App';
            export const a = 1, b = 2;
            export const { x, y: z } = { x: 10, y: 20 };
            export const [first, ...rest] = [1, 2, 3];
        "#;
        let res = transform_es_module(src, "https://app.softn.local/store.js");
        assert!(res.code.contains("import(data) { return data; }"), "got: {}", res.code);
        assert!(!res.code.contains("__importDynamic(data)"), "got: {}", res.code);
        assert!(res.code.contains("function App() { return 1; }"), "got: {}", res.code);
        assert!(res.code.contains("Object.defineProperty(__exports, \"default\", { enumerable: true, configurable: true, get: function() { return App; }"), "got: {}", res.code);
        for name in ["a", "b", "x", "z", "first", "rest"] {
            assert!(
                res.code.contains(&format!("Object.defineProperty(__exports, \"{name}\"")),
                "missing export {name} in: {}",
                res.code
            );
        }
    }
}
