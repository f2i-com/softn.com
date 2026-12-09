//! Legacy SoftN v1 `.ui` + `.logic` Compiler (Zero-React!).
//!
//! Compiles real-world SoftN v1 `.ui` + `.logic` apps (such as `Showcase`, `Outerstead`,
//! `Outermate`, `Scorchline`, `Urbanward`, `PotatoPeeler`, `GlamourStudio`, and `Fieldnotes`)
//! directly into standard HTML5 + CSS + VDOM-driven Vanilla JS modules that execute inside
//! the sandboxed v2 ZIPP WASM Worker container — with ZERO host React!
//!
//! Supported v1 features & directives:
//! - `//` single-line comments and `<!-- ... -->` HTML comments
//! - Recursive `<import Name from="./path.ui" />` multi-file component imports + `<slot />`
//! - Multiple `<logic src="..." />`, inline `<logic>...</logic>`, and relative `.logic` imports
//! - `<data><collection name="..." as="..." /></data>` live XDB hydration
//! - `<style>...</style>` extraction & merging across imported `.ui` files
//! - `#if (cond) ... #elseif (cond) ... #else ... #end` AND element-level `if={cond}`
//! - `#each (item[, idx] in list) [key={...}] ... #empty ... #end`
//! - Unquoted attribute values (`direction=vertical`, `gap=lg`, `variant=ghost`, `@click=fn`)
//! - `{expr}` text interpolation, `attr={expr}`, `style={{...}}`, `onXxx={fn}` auto-rerender
//! - `@click` / `@change` / `@input` / `@submit` / `@close` / `@reorder` / `@tick` / etc.
//! - `:bind={varName}` two-way binding preserving input focus via VDOM diffing
//! - Full SoftN v1 component library rendered via `globalThis.__softnUiH` / `__softnV1`

use crate::archive::ContainerArchive;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompiledLegacyUi {
    pub html: String,
    pub js: String,
    pub css: String,
    pub collections: Vec<String>,
    #[serde(default)]
    pub python_files: Vec<String>,
    #[serde(default)]
    pub diagnostics: Vec<String>,
}

#[derive(Debug, Clone)]
struct CollectionBinding {
    name: String,
    alias: String,
}

struct CompileCollector {
    logic_code: String,
    css: String,
    collections: Vec<CollectionBinding>,
    /// Component name -> compiled JS function body
    components: BTreeMap<String, String>,
    /// Track visited `.ui` and `.logic` paths to avoid duplicate inclusion / cycles
    visited_ui: BTreeSet<String>,
    /// Map visited `.ui` path -> first compiled component name so aliased imports delegate
    visited_ui_comp: BTreeMap<String, String>,
    visited_logic: BTreeSet<String>,
    python_files: Vec<String>,
    diagnostics: Vec<String>,
}

fn is_valid_js_ident(s: &str) -> bool {
    let bytes = s.as_bytes();
    if bytes.is_empty() || !is_ident_start(bytes[0]) {
        return false;
    }
    bytes[1..].iter().all(|&b| is_ident_char(b))
}

fn is_safe_bind_lvalue(s: &str) -> bool {
    let trimmed = s.trim();
    if trimmed.is_empty() {
        return false;
    }
    // Allow simple identifier or dotted identifier chain (e.g. `foo`, `item.done`, `state.user.name`)
    trimmed.split('.').all(is_valid_js_ident)
}

fn escape_html_text(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&#39;"),
            _ => out.push(ch),
        }
    }
    out
}

fn extract_app_title(nodes: &[UiNode]) -> Option<String> {
    for n in nodes {
        if let UiNode::Element {
            tag, attrs, children, ..
        } = n
        {
            if tag == "App" {
                for (k, v) in attrs {
                    if k == "title" {
                        if let AttrVal::Str(s) = v {
                            let t = s.trim();
                            if !t.is_empty() {
                                return Some(t.to_string());
                            }
                        }
                    }
                }
            }
            if let Some(found) = extract_app_title(children) {
                return Some(found);
            }
        }
    }
    None
}

fn looks_like_statements(code: &str) -> bool {
    let t = code.trim();
    if t.is_empty() {
        return false;
    }
    // Keywords that can only start statements (never valid inside `const __res = (...);`)
    for kw in [
        "if", "for", "while", "switch", "try", "const", "let", "var", "return", "throw", "do",
    ] {
        if let Some(rest) = t.strip_prefix(kw) {
            if rest.is_empty()
                || rest.starts_with(|c: char| c.is_ascii_whitespace() || c == '(' || c == '{')
            {
                return true;
            }
        }
    }
    // Check for a top-level semicolon outside strings/parens/braces/brackets
    let bytes = t.as_bytes();
    let mut i = 0;
    let mut depth_p = 0i32;
    let mut depth_b = 0i32;
    let mut depth_k = 0i32;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' || b == b'\'' || b == b'`' {
            let q = b;
            i += 1;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(bytes.len());
                } else if bytes[i] == q {
                    i += 1;
                    break;
                } else {
                    i += 1;
                }
            }
            continue;
        }
        match b {
            b'(' => depth_p += 1,
            b')' => depth_p -= 1,
            b'{' => depth_b += 1,
            b'}' => depth_b -= 1,
            b'[' => depth_k += 1,
            b']' => depth_k -= 1,
            b';' if depth_p == 0 && depth_b == 0 && depth_k == 0 => return true,
            _ => {}
        }
        i += 1;
    }
    false
}

/// Compile a SoftN v1 `.ui` file (and all imported `.ui` / `.logic` files in `archive`) into
/// standard HTML + CSS + focus-preserving VDOM JS ready to run in the v2 sandboxed container!
pub fn compile_legacy_ui(
    ui_source: &str,
    ui_path: &str,
    archive: Option<&ContainerArchive>,
) -> CompiledLegacyUi {
    let mut col = CompileCollector {
        logic_code: String::new(),
        css: String::new(),
        collections: Vec::new(),
        components: BTreeMap::new(),
        visited_ui: BTreeSet::new(),
        visited_ui_comp: BTreeMap::new(),
        visited_logic: BTreeSet::new(),
        python_files: Vec::new(),
        diagnostics: Vec::new(),
    };
    col.visited_ui.insert(ui_path.to_string());

    // Pre-load manifest-ordered `.logic` modules (e.g., Outerstead `00-state.logic` .. `logic/main.logic`)
    if let Some(arch) = archive {
        for lp in &arch.manifest.logic_files {
            if let Some(resolved) = arch.resolve_frontend_path(lp, "") {
                if resolved.to_ascii_lowercase().ends_with(".py") {
                    if !col.python_files.contains(&resolved) {
                        col.python_files.push(resolved);
                    }
                    continue;
                }
                if !arch.is_frontend_private_path(&resolved) {
                    load_logic_recursive(&resolved, arch, &mut col, 0);
                }
            }
        }
    }

    let root_nodes = process_ui_file(ui_source, ui_path, archive, &mut col);

    let comp_names: BTreeSet<String> = col.components.keys().cloned().collect();
    let root_expr = emit_nodes_expr(&root_nodes, &comp_names);

    // Emit compiled imported components (each shares top-level `.logic` state & renders via VDOM)
    let mut comp_defs = String::new();
    for (name, body_expr) in &col.components {
        if !is_valid_js_ident(name) {
            continue;
        }
        comp_defs.push_str(&format!(
            "function __ui_comp_{name}(__props) {{\n  const props = __props || {{}};\n  const children = props.children != null ? props.children : null;\n  return {body_expr};\n}}\n"
        ));
    }

    // Emit `<data><collection name="..." as="..." /></data>` bindings
    let mut data_decls = String::new();
    let mut data_sync = String::new();
    let mut seen_aliases = BTreeSet::new();
    for cb in &col.collections {
        if !is_valid_js_ident(&cb.alias) || !seen_aliases.insert(cb.alias.clone()) {
            continue;
        }
        if !logic_declares_var(&col.logic_code, &cb.alias) {
            data_decls.push_str(&format!("let {} = [];\n", cb.alias));
        }
        data_sync.push_str(&format!(
            "  {} = db.query({});\n",
            cb.alias,
            serde_json::to_string(&cb.name).unwrap()
        ));
    }

    // Provide safe fallback shims for classic `.logic` globals only if not declared by logic code
    let mut prelude_shims = String::new();
    for (ident, expr) in [
        ("storage", "globalThis.softn.storage"),
        ("audio", "globalThis.softn.audio"),
        ("files", "globalThis.softn.files"),
    ] {
        if !logic_declares_var(&col.logic_code, ident) {
            prelude_shims.push_str(&format!("const {ident} = {expr};\n"));
        }
    }

    let logic_code = &col.logic_code;
    let css = &col.css;

    // Collect top-level mutable `.logic` variables actually referenced by the `.ui` template
    // so high-frequency move/hover & window events skip full VDOM re-renders when no UI state changed!
    let mut tracked_vars: Vec<String> = Vec::new();
    let mut candidate_vars = extract_top_level_mutable_vars(logic_code);
    for cb in &col.collections {
        candidate_vars.insert(cb.alias.clone());
    }
    for var in candidate_vars {
        if expr_references_ident(&root_expr, &var) || expr_references_ident(&comp_defs, &var) {
            tracked_vars.push(var);
        }
    }

    let mut ui_dirty_checks = String::new();
    let mut ui_capture_lines = String::new();
    for (idx, var) in tracked_vars.iter().enumerate() {
        ui_dirty_checks.push_str(&format!(
            "  if (typeof {var} !== 'undefined' && __uiPrev[{idx}] !== {var}) {{ __uiPrev[{idx}] = {var}; __d = true; }}\n"
        ));
        ui_capture_lines.push_str(&format!(
            "  if (typeof {var} !== 'undefined') __uiPrev[{idx}] = {var};\n"
        ));
    }
    let has_tracked_vars = !tracked_vars.is_empty();
    let move_fallback = if has_tracked_vars {
        "  if (__syncUiStateDirty()) __renderUi();"
    } else {
        "  __renderUi();"
    };

    let js = format!(
        r#"// Compiled from SoftN v1 .ui by softn-core (Zero Host React!)
import {{ db as __softnDb }} from 'softn:db';
const db = __softnDb;
{prelude_shims}{data_decls}
const __h = globalThis.__softnUiH;
const __vRender = globalThis.__softnUiRender;

function __syncData() {{
{data_sync}}}

{logic_code}

__syncData();

const __uiPrev = [];
function __captureUiState() {{
{ui_capture_lines}}}
function __syncUiStateDirty() {{
  let __d = false;
{ui_dirty_checks}  return __d;
}}

function __safeRenderUi() {{
  try {{ __renderUi(); }} catch (_) {{}}
}}
function __formatHandlerErr(fnName, __err) {{
  const __msg = (__err && __err.message) ? __err.message : String(__err);
  if (__msg.indexOf('failed in ') === 0) return __err instanceof Error ? __err : new Error(__msg);
  const __e = new Error('failed in ' + (fnName || 'handler') + ': ' + __msg);
  if (__err && __err.stack) {{ try {{ __e.stack = __err.stack; }} catch (_) {{}} }}
  return __e;
}}

function __wrapEv(fn) {{
  if (typeof fn !== 'function') return fn;
  return function() {{
    let __r;
    try {{
      __r = fn.apply(this, arguments);
    }} catch (__err) {{
      __safeRenderUi();
      throw __formatHandlerErr(fn.name, __err);
    }}
    if (__r && typeof __r.then === 'function') __r.then(__safeRenderUi, __safeRenderUi);
    __renderUi();
    return __r;
  }};
}}

function __invokeHandler(fnOrResult, ev) {{
  let __r = fnOrResult;
  if (typeof fnOrResult === 'function') {{
    try {{
      __r = fnOrResult(ev);
    }} catch (__err) {{
      __safeRenderUi();
      throw __formatHandlerErr(fnOrResult.name, __err);
    }}
  }}
  if (__r && typeof __r.then === 'function') {{
    __r.then(__safeRenderUi, __safeRenderUi);
  }}
  __renderUi();
}}

function __renderMoveUi() {{
{move_fallback}
}}

function __invokeMoveHandler(fnOrResult, ev) {{
  let __r = fnOrResult;
  if (typeof fnOrResult === 'function') {{
    try {{
      __r = fnOrResult(ev);
    }} catch (__err) {{
      try {{ __renderMoveUi(); }} catch (_) {{}}
      throw __formatHandlerErr(fnOrResult.name, __err);
    }}
  }}
  if (__r && typeof __r.then === 'function') {{
    __r.then(__safeRenderUi, __safeRenderUi);
  }}
{move_fallback}
}}

{comp_defs}
let __rendering = false;
let __rerenderQueued = false;
function __renderUi() {{
  if (__rendering) {{
    __rerenderQueued = true;
    return;
  }}
  __rendering = true;
  try {{
    __captureUiState();
    const __mount = document.getElementById('softn-v1-root');
    if (!__mount) return;
    const __tree = {root_expr};
    __vRender(__tree, __mount);
  }} finally {{
    __rendering = false;
    if (__rerenderQueued) {{
      __rerenderQueued = false;
      queueMicrotask(__renderUi);
    }}
  }}
}}

globalThis.__softnAfterWindowEvent = function(evType) {{
  if (evType && evType !== 'mousemove' && evType !== 'pointermove') {{
    __renderUi();
    return;
  }}
  if (__syncUiStateDirty()) __renderUi();
}};

if (typeof db.subscribe === 'function') {{
  db.subscribe('*', function() {{ __syncData(); __renderUi(); }});
}}
if (typeof _init === 'function') {{
  try {{
    const __initRes = _init();
    if (__initRes && typeof __initRes.then === 'function') __initRes.then(__safeRenderUi, __safeRenderUi);
  }} catch (e) {{ console.error('[SoftN v1 _init]', e); }}
}}
__renderUi();
"#
    );

    let mut safe_css = String::with_capacity(css.len());
    let css_bytes = css.as_bytes();
    let mut ci = 0;
    while ci < css_bytes.len() {
        if ci + 7 <= css_bytes.len() && css_bytes[ci..ci + 7].eq_ignore_ascii_case(b"</style") {
            safe_css.push_str("<\\/");
            safe_css.push_str(&css[ci + 2..ci + 7]);
            ci += 7;
        } else {
            let ch = css[ci..].chars().next().unwrap();
            safe_css.push(ch);
            ci += ch.len_utf8();
        }
    }
    let resolved_title = extract_app_title(&root_nodes).or_else(|| {
        archive
            .map(|a| a.manifest.name.trim())
            .filter(|n| !n.is_empty() && *n != "SoftN App")
            .map(str::to_string)
    });
    let title_tag = match resolved_title {
        Some(t) => format!("<title>{}</title>", escape_html_text(&t)),
        None => String::new(),
    };
    let html = format!(
        r#"<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  {title_tag}
  <link rel="stylesheet" href="softn:ui.css" />
  <style>
{safe_css}
  </style>
  <script type="module" src="./__legacy_ui_entry.js"></script>
</head>
<body style="margin:0;padding:0;width:100%;height:100%">
  <div id="softn-v1-root" style="width:100%;height:100%;min-height:100%;position:relative"></div>
</body>
</html>"#
    );

    let collection_names = col.collections.into_iter().map(|c| c.name).collect();
    CompiledLegacyUi {
        html,
        js,
        css: col.css,
        collections: collection_names,
        python_files: col.python_files,
        diagnostics: col.diagnostics,
    }
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b'$'
}

fn is_ident_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$'
}

fn expr_references_ident(haystack: &str, ident: &str) -> bool {
    let bytes = haystack.as_bytes();
    for (idx, _) in haystack.match_indices(ident) {
        let before_ok = idx == 0 || !is_ident_char(bytes[idx - 1]);
        let after = idx + ident.len();
        let after_ok = after >= bytes.len() || !is_ident_char(bytes[after]);
        if before_ok && after_ok {
            return true;
        }
    }
    false
}

/// Extract top-level mutable variable names (`let` / `var` at brace depth 0) from `.logic` code.
fn extract_top_level_mutable_vars(logic: &str) -> BTreeSet<String> {
    extract_top_level_declared_vars(logic, false)
}

/// Extract top-level declared identifiers at brace/paren/bracket depth 0 from `.logic` code,
/// accurately skipping line/block comments, regex literals, strings, and template literals.
fn extract_top_level_declared_vars(logic: &str, include_const_and_fn: bool) -> BTreeSet<String> {
    let mut vars = BTreeSet::new();
    let bytes = logic.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut brace_depth = 0usize;
    let mut paren_depth = 0usize;
    let mut bracket_depth = 0usize;

    while i < len {
        let b = bytes[i];
        // Line comment
        if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            while i < len && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        // Block comment
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(len);
            continue;
        }
        // Regex literal heuristic: `/` after operator/keyword/punctuation/newline (avoiding division after ident/number/`)`/`]`)
        if b == b'/' {
            let mut prev_pos = i;
            let mut prev_non_ws: Option<u8> = None;
            while prev_pos > 0 {
                prev_pos -= 1;
                let pb = bytes[prev_pos];
                if !matches!(pb, b' ' | b'\t' | b'\r') {
                    prev_non_ws = Some(pb);
                    break;
                }
            }
            let can_start_regex = matches!(
                prev_non_ws,
                None | Some(b'(' | b'[' | b'{' | b',' | b';' | b':' | b'=' | b'!' | b'?' | b'&' | b'|' | b'^' | b'~' | b'+' | b'-' | b'*' | b'%' | b'<' | b'>' | b'\n')
            );
            if can_start_regex {
                let mut j = i + 1;
                let mut in_class = false;
                let mut closed = false;
                while j < len && bytes[j] != b'\n' {
                    if bytes[j] == b'\\' {
                        j = (j + 2).min(len);
                    } else if bytes[j] == b'[' {
                        in_class = true;
                        j += 1;
                    } else if bytes[j] == b']' && in_class {
                        in_class = false;
                        j += 1;
                    } else if bytes[j] == b'/' && !in_class {
                        j += 1;
                        while j < len && bytes[j].is_ascii_alphabetic() {
                            j += 1;
                        }
                        closed = true;
                        break;
                    } else {
                        j += 1;
                    }
                }
                if closed {
                    i = j;
                    continue;
                }
            }
        }
        // Strings & template literals (tracking `${ ... }` inside template strings!)
        if b == b'"' || b == b'\'' {
            let q = b;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                } else if bytes[i] == q {
                    i += 1;
                    break;
                } else {
                    i += 1;
                }
            }
            continue;
        }
        if b == b'`' {
            i += 1;
            let mut tpl_expr_depth = 0usize;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                } else if tpl_expr_depth == 0 && bytes[i] == b'`' {
                    i += 1;
                    break;
                } else if tpl_expr_depth == 0 && bytes[i] == b'$' && bytes.get(i + 1) == Some(&b'{') {
                    tpl_expr_depth = 1;
                    i += 2;
                } else if tpl_expr_depth > 0 {
                    if bytes[i] == b'{' {
                        tpl_expr_depth += 1;
                    } else if bytes[i] == b'}' {
                        tpl_expr_depth -= 1;
                    }
                    i += 1;
                } else {
                    i += 1;
                }
            }
            continue;
        }
        match b {
            b'{' => {
                brace_depth += 1;
                i += 1;
                continue;
            }
            b'}' => {
                brace_depth = brace_depth.saturating_sub(1);
                i += 1;
                continue;
            }
            b'(' => {
                paren_depth += 1;
                i += 1;
                continue;
            }
            b')' => {
                paren_depth = paren_depth.saturating_sub(1);
                i += 1;
                continue;
            }
            b'[' => {
                bracket_depth += 1;
                i += 1;
                continue;
            }
            b']' => {
                bracket_depth = bracket_depth.saturating_sub(1);
                i += 1;
                continue;
            }
            _ => {}
        }

        if brace_depth == 0 && paren_depth == 0 && bracket_depth == 0 && is_ident_start(b) {
            let start = i;
            while i < len && is_ident_char(bytes[i]) {
                i += 1;
            }
            let word = &logic[start..i];
            if include_const_and_fn && matches!(word, "function" | "class") {
                while i < len && matches!(bytes[i], b' ' | b'\t' | b'\r' | b'\n' | b'*') {
                    i += 1;
                }
                if i < len && is_ident_start(bytes[i]) {
                    let ns = i;
                    while i < len && is_ident_char(bytes[i]) {
                        i += 1;
                    }
                    vars.insert(logic[ns..i].to_string());
                }
                continue;
            }
            if word == "let" || word == "var" || (include_const_and_fn && word == "const") {
                // Parse comma-separated top-level declarations (`let a = 1, b = 2;`)
                let mut decl_brace = 0usize;
                let mut decl_paren = 0usize;
                let mut decl_bracket = 0usize;
                let mut expect_ident = true;
                while i < len {
                    while i < len && matches!(bytes[i], b' ' | b'\t' | b'\r') {
                        i += 1;
                    }
                    if i >= len {
                        break;
                    }
                    let c = bytes[i];
                    if c == b'/' && bytes.get(i + 1) == Some(&b'/') {
                        while i < len && bytes[i] != b'\n' {
                            i += 1;
                        }
                        break;
                    }
                    if c == b'/' && bytes.get(i + 1) == Some(&b'*') {
                        i += 2;
                        while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                            i += 1;
                        }
                        i = (i + 2).min(len);
                        continue;
                    }
                    if c == b'"' || c == b'\'' || c == b'`' {
                        let q = c;
                        i += 1;
                        while i < len {
                            if bytes[i] == b'\\' {
                                i = (i + 2).min(len);
                            } else if bytes[i] == q {
                                i += 1;
                                break;
                            } else {
                                i += 1;
                            }
                        }
                        continue;
                    }
                    if decl_brace == 0 && decl_paren == 0 && decl_bracket == 0 {
                        if c == b';' || (c == b'\n' && !expect_ident) {
                            i += 1;
                            break;
                        }
                        if expect_ident {
                            if c == b'\n' {
                                i += 1;
                                continue;
                            }
                            if is_ident_start(c) {
                                let ns = i;
                                while i < len && is_ident_char(bytes[i]) {
                                    i += 1;
                                }
                                vars.insert(logic[ns..i].to_string());
                                expect_ident = false;
                                continue;
                            } else if c == b'{' || c == b'[' {
                                // Collect top-level (and nested) destructured binding identifiers
                                // (`const { audio, a: { b = "x,y" } } = ...`, `let [x, [y]] = ...`)
                                i = collect_destructured_bindings(logic, i, &mut vars, 0);
                                expect_ident = false;
                                continue;
                            } else {
                                break;
                            }
                        }
                        if c == b',' {
                            expect_ident = true;
                            i += 1;
                            continue;
                        }
                    }
                    match c {
                        b'{' => decl_brace += 1,
                        b'}' => decl_brace = decl_brace.saturating_sub(1),
                        b'(' => decl_paren += 1,
                        b')' => decl_paren = decl_paren.saturating_sub(1),
                        b'[' => decl_bracket += 1,
                        b']' => decl_bracket = decl_bracket.saturating_sub(1),
                        _ => {}
                    }
                    i += 1;
                }
            }
            continue;
        }
        i += 1;
    }
    vars
}

fn skip_js_string_or_comment(bytes: &[u8], i: usize) -> Option<usize> {
    let len = bytes.len();
    if i >= len {
        return None;
    }
    let b = bytes[i];
    if b == b'"' || b == b'\'' || b == b'`' {
        let mut p = i + 1;
        while p < len {
            if bytes[p] == b'\\' {
                p = (p + 2).min(len);
            } else if bytes[p] == b {
                return Some(p + 1);
            } else {
                p += 1;
            }
        }
        return Some(len);
    }
    if b == b'/' && i + 1 < len {
        if bytes[i + 1] == b'/' {
            let mut p = i + 2;
            while p < len && bytes[p] != b'\n' {
                p += 1;
            }
            return Some(p);
        }
        if bytes[i + 1] == b'*' {
            let mut p = i + 2;
            while p + 1 < len && !(bytes[p] == b'*' && bytes[p + 1] == b'/') {
                p += 1;
            }
            return Some(if p + 1 < len { p + 2 } else { len });
        }
    }
    None
}

const MAX_DESTRUCTURE_DEPTH: usize = 64;

fn collect_destructured_bindings(
    logic: &str,
    start: usize,
    vars: &mut BTreeSet<String>,
    depth: usize,
) -> usize {
    let bytes = logic.as_bytes();
    let len = bytes.len();
    if start >= len {
        return start;
    }
    let open = bytes[start];
    let close = if open == b'{' { b'}' } else { b']' };
    if depth >= MAX_DESTRUCTURE_DEPTH {
        // Bound recursion on untrusted deeply nested destructuring patterns (`let [[[[...`).
        let mut nest = 1usize;
        let mut i = start + 1;
        while i < len && nest > 0 {
            if let Some(next) = skip_js_string_or_comment(bytes, i) {
                i = next;
                continue;
            }
            if bytes[i] == open {
                nest += 1;
            } else if bytes[i] == close {
                nest -= 1;
            }
            i += 1;
        }
        return i;
    }
    let mut i = start + 1;
    let mut in_key = open == b'{';
    let mut last_ident: Option<String> = None;

    while i < len {
        if let Some(next) = skip_js_string_or_comment(bytes, i) {
            i = next;
            continue;
        }
        let dc = bytes[i];
        if dc == close {
            if let Some(id) = last_ident.take() {
                vars.insert(id);
            }
            return i + 1;
        }
        if dc == b'{' || dc == b'[' {
            // Nested object/array destructuring pattern (e.g. `{ svc: { audio } }` or `[[a, b]]`)
            // or computed property key `[expr]: binding` when in object key position.
            if open == b'{' && in_key && dc == b'[' {
                // Skip computed key `[...]` without recording its expression as a binding.
                let mut bdepth = 1usize;
                i += 1;
                while i < len && bdepth > 0 {
                    if let Some(next) = skip_js_string_or_comment(bytes, i) {
                        i = next;
                        continue;
                    }
                    if bytes[i] == b'[' {
                        bdepth += 1;
                    } else if bytes[i] == b']' {
                        bdepth -= 1;
                    }
                    i += 1;
                }
                last_ident = None;
                continue;
            }
            last_ident = None;
            i = collect_destructured_bindings(logic, i, vars, depth + 1);
            continue;
        }
        if dc == b':' && open == b'{' && in_key {
            last_ident = None;
            in_key = false;
            i += 1;
            continue;
        }
        if dc == b'=' {
            if let Some(id) = last_ident.take() {
                vars.insert(id);
            }
            // Skip default initializer while honoring strings, comments, and balanced brackets.
            i += 1;
            let mut p = 0usize;
            while i < len {
                if let Some(next) = skip_js_string_or_comment(bytes, i) {
                    i = next;
                    continue;
                }
                let ic = bytes[i];
                if ic == b'(' || ic == b'[' || ic == b'{' {
                    p += 1;
                } else if ic == b')' || ic == b']' || ic == b'}' {
                    if p == 0 && ic == close {
                        break;
                    }
                    p = p.saturating_sub(1);
                } else if ic == b',' && p == 0 {
                    break;
                }
                i += 1;
            }
            continue;
        }
        if dc == b',' {
            if let Some(id) = last_ident.take() {
                vars.insert(id);
            }
            in_key = open == b'{';
            i += 1;
            continue;
        }
        if is_ident_start(dc) {
            let ns = i;
            while i < len && is_ident_char(bytes[i]) {
                i += 1;
            }
            last_ident = Some(logic[ns..i].to_string());
            continue;
        }
        i += 1;
    }
    if let Some(id) = last_ident {
        vars.insert(id);
    }
    len
}

fn logic_declares_var(logic: &str, name: &str) -> bool {
    extract_top_level_declared_vars(logic, true).contains(name)
}

fn match_raw_block_open(src: &str, pos: usize) -> Option<(&'static str, usize)> {
    let bytes = &src.as_bytes()[pos..];
    for tag in ["logic", "style"] {
        let tlen = tag.len();
        if bytes.len() > 1 + tlen
            && bytes[0] == b'<'
            && bytes[1..1 + tlen].eq_ignore_ascii_case(tag.as_bytes())
        {
            let next_b = bytes[1 + tlen];
            if !next_b.is_ascii_whitespace() && next_b != b'>' && next_b != b'/' {
                continue;
            }
            // Scan to closing `>` of the opening tag, respecting quoted attribute values.
            let mut i = 1 + tlen;
            let mut quote: Option<u8> = None;
            while i < bytes.len() {
                let b = bytes[i];
                if let Some(q) = quote {
                    if b == q {
                        quote = None;
                    }
                } else if b == b'"' || b == b'\'' {
                    quote = Some(b);
                } else if b == b'>' {
                    // Self-closing `<logic src="..." />` has no raw body.
                    let mut back = i;
                    while back > 1 + tlen && bytes[back - 1].is_ascii_whitespace() {
                        back -= 1;
                    }
                    if back > 1 + tlen && bytes[back - 1] == b'/' {
                        return None;
                    }
                    return Some((tag, pos + i + 1));
                }
                i += 1;
            }
        }
    }
    None
}

/// Finds `(close_tag_start, close_tag_end)` for a raw `<logic>` / `<style>` block
/// while skipping single/double/template strings, JS regex literals, and `//` / `/* ... */`
/// comments so literals containing `"</logic>"`, `"</style>"`, or quotes never mis-parse the block.
fn find_raw_block_close_span(src: &str, start: usize, tag: &str) -> Option<(usize, usize)> {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let tlen = tag.len();
    let is_logic = tag.eq_ignore_ascii_case("logic");
    let mut i = start;
    let mut prev_sig: Option<u8> = None;
    while i + 2 + tlen < len {
        let b = bytes[i];
        if b == b'/' && i + 1 < len {
            if bytes[i + 1] == b'*' {
                i += 2;
                while i + 1 < len && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                    i += 1;
                }
                i = (i + 2).min(len);
                continue;
            }
            if is_logic && bytes[i + 1] == b'/' {
                i += 2;
                while i < len && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
            if is_logic && can_precede_regex(prev_sig) {
                if let Some(after_re) = try_skip_regex_literal(bytes, i) {
                    i = after_re;
                    prev_sig = Some(b'/');
                    continue;
                }
            }
        }
        if b == b'\'' || b == b'"' || (is_logic && b == b'`') {
            let quote = b;
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                    continue;
                }
                if bytes[i] == quote {
                    i += 1;
                    break;
                }
                i += 1;
            }
            prev_sig = Some(quote);
            continue;
        }
        if b == b'<'
            && bytes[i + 1] == b'/'
            && bytes[i + 2..i + 2 + tlen].eq_ignore_ascii_case(tag.as_bytes())
        {
            let mut j = i + 2 + tlen;
            while j < len && bytes[j].is_ascii_whitespace() {
                j += 1;
            }
            if j < len && bytes[j] == b'>' {
                return Some((i, j + 1));
            }
        }
        if !b.is_ascii_whitespace() {
            prev_sig = Some(b);
        }
        i += 1;
    }
    None
}

fn find_raw_block_close(src: &str, start: usize, tag: &str) -> Option<usize> {
    find_raw_block_close_span(src, start, tag).map(|(_, end)| end)
}

fn strip_html_comments_preserving_lines(src: &str) -> String {
    let mut out = String::with_capacity(src.len());
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut seg_start = 0usize;
    while i < len {
        if bytes[i] == b'<' {
            // Preserve live `<logic>...</logic>` and `<style>...</style>` blocks verbatim so
            // strings like `"<!--"` inside JS or CSS never trigger HTML comment stripping.
            if let Some((tag, body_start)) = match_raw_block_open(src, i) {
                let end = find_raw_block_close(src, body_start, tag).unwrap_or(len);
                i = end;
                continue;
            }
            if src[i..].starts_with("<!--") {
                out.push_str(&src[seg_start..i]);
                let after_open = i + 4;
                if let Some(rel_end) = src[after_open..].find("-->") {
                    for b in bytes[after_open..after_open + rel_end].iter() {
                        if *b == b'\n' {
                            out.push('\n');
                        }
                    }
                    i = after_open + rel_end + 3;
                    seg_start = i;
                    continue;
                }
                for b in bytes[after_open..].iter() {
                    if *b == b'\n' {
                        out.push('\n');
                    }
                }
                return out;
            }
        }
        i += 1;
    }
    out.push_str(&src[seg_start..]);
    out
}

fn splice_preserving_lines(before: &str, removed_len_newlines: usize, after: &str) -> String {
    let mut out = String::with_capacity(before.len() + removed_len_newlines + after.len());
    out.push_str(before);
    for _ in 0..removed_len_newlines {
        out.push('\n');
    }
    out.push_str(after);
    out
}

fn process_ui_file(
    ui_source: &str,
    ui_path: &str,
    archive: Option<&ContainerArchive>,
    col: &mut CompileCollector,
) -> Vec<UiNode> {
    // Strip HTML comments FIRST (preserving newlines) so commented-out <logic>/<data>/<style>/<import>
    // blocks are never compiled or executed and diagnostic line numbers stay exact.
    let mut rest = strip_html_comments_preserving_lines(ui_source);

    // 1. Extract `<logic src="..." />` and inline `<logic>...</logic>`
    while let Some((before, (attrs, body), after)) = extract_tag_block(&rest, "logic") {
        let removed_nl = rest.len()
            .saturating_sub(before.len() + after.len());
        let nl_count = rest.as_bytes()[before.len()..before.len() + removed_nl]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        let lang_is_python = extract_attr(&attrs, "lang")
            .or_else(|| extract_attr(&attrs, "type"))
            .is_some_and(|l| l.eq_ignore_ascii_case("python") || l.eq_ignore_ascii_case("py") || l.eq_ignore_ascii_case("text/python"));
        if let Some(src_attr) = extract_attr(&attrs, "src") {
            if let Some(arch) = archive {
                if let Some(resolved) = arch.resolve_frontend_path(&src_attr, ui_path) {
                    if lang_is_python || resolved.to_ascii_lowercase().ends_with(".py") {
                        if !col.python_files.contains(&resolved) {
                            col.python_files.push(resolved);
                        }
                    } else if !arch.is_frontend_private_path(&resolved) {
                        load_logic_recursive(&resolved, arch, col, 0);
                    }
                }
            } else if (lang_is_python || src_attr.to_ascii_lowercase().ends_with(".py"))
                && !col.python_files.contains(&src_attr)
            {
                col.python_files.push(src_attr);
            }
        }
        if !body.trim().is_empty() {
            if lang_is_python {
                let inline_id = format!("{ui_path}#inline-python");
                if !col.python_files.contains(&inline_id) {
                    col.python_files.push(inline_id);
                }
            } else {
                let inlined = inline_logic_imports(&body, ui_path, archive, col, 0);
                col.logic_code.push_str(&inlined);
                col.logic_code.push('\n');
            }
        }
        rest = splice_preserving_lines(&before, nl_count, &after);
    }

    // 2. Extract `<data>...</data>` collection declarations
    while let Some((before, (_attrs, body), after)) = extract_tag_block(&rest, "data") {
        let removed_nl = rest.len().saturating_sub(before.len() + after.len());
        let nl_count = rest.as_bytes()[before.len()..before.len() + removed_nl]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        let mut scan = body.as_str();
        while let Some(pos) = scan.find("<collection") {
            let tail = &scan[pos..];
            let end = tail.find('>').unwrap_or(tail.len());
            let tag_attrs = &tail[..end];
            if let Some(name) = extract_attr(tag_attrs, "name") {
                let alias = extract_attr(tag_attrs, "as").unwrap_or_else(|| name.clone());
                if is_valid_js_ident(&alias) {
                    col.collections.push(CollectionBinding { name, alias });
                }
            }
            scan = &tail[end.min(tail.len())..];
        }
        rest = splice_preserving_lines(&before, nl_count, &after);
    }

    // 3. Extract `<style>...</style>`
    while let Some((before, (_attrs, body), after)) = extract_tag_block(&rest, "style") {
        let removed_nl = rest.len().saturating_sub(before.len() + after.len());
        let nl_count = rest.as_bytes()[before.len()..before.len() + removed_nl]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        col.css.push_str(&body);
        col.css.push('\n');
        rest = splice_preserving_lines(&before, nl_count, &after);
    }

    // 4. Strip `//` single-line comments from template markup (preserving URLs like `https://` & quoted strings)
    rest = strip_ui_line_comments(&rest);

    // 5. Extract `<import Name from="./path.ui" />` directives recursively!
    let mut local_imports: Vec<(String, String)> = Vec::new();
    while let Some((before, attrs, after)) = extract_import_tag(&rest) {
        let removed_nl = rest.len().saturating_sub(before.len() + after.len());
        let nl_count = rest.as_bytes()[before.len()..before.len() + removed_nl]
            .iter()
            .filter(|&&b| b == b'\n')
            .count();
        if let Some((comp_name, from_path)) = parse_import_attrs(&attrs) {
            if is_valid_js_ident(&comp_name) {
                local_imports.push((comp_name, from_path));
            }
        }
        rest = splice_preserving_lines(&before, nl_count, &after);
    }

    let mut deferred_components: Vec<(String, Vec<UiNode>)> = Vec::new();
    for (comp_name, from_path) in local_imports {
        if let Some(arch) = archive {
            if let Some(resolved) = arch.resolve_frontend_path(&from_path, ui_path) {
                if arch.is_frontend_private_path(&resolved) || col.visited_ui.len() >= 128 {
                    continue;
                }
                if !col.visited_ui.contains(&resolved) {
                    col.visited_ui.insert(resolved.clone());
                    col.visited_ui_comp.insert(resolved.clone(), comp_name.clone());
                    if let Some(sub_src) = arch.read_text(&resolved).map(str::to_string) {
                        let sub_nodes = process_ui_file(&sub_src, &resolved, archive, col);
                        deferred_components.push((comp_name.clone(), sub_nodes));
                    }
                } else if !col.components.contains_key(&comp_name) {
                    if let Some(orig) = col.visited_ui_comp.get(&resolved).cloned() {
                        if orig != comp_name && is_valid_js_ident(&orig) {
                            col.components.insert(comp_name.clone(), format!("__ui_comp_{orig}(__props)"));
                        } else {
                            col.components.insert(comp_name.clone(), "null".into());
                        }
                    } else {
                        col.components.insert(comp_name.clone(), "null".into());
                    }
                }
            }
        }
    }

    // Register placeholder keys first so sibling/nested components see each other
    for (comp_name, _) in &deferred_components {
        col.components
            .entry(comp_name.clone())
            .or_insert_with(|| "null".into());
    }
    let known_names: BTreeSet<String> = col.components.keys().cloned().collect();
    for (comp_name, sub_nodes) in deferred_components {
        let expr = if sub_nodes.is_empty() {
            "null".to_string()
        } else {
            emit_nodes_expr(&sub_nodes, &known_names)
        };
        col.components.insert(comp_name, expr);
    }

    parse_ui_template_with_diagnostics(&rest, ui_path, &mut col.diagnostics)
}

fn load_logic_recursive(
    logic_path: &str,
    archive: &ContainerArchive,
    col: &mut CompileCollector,
    depth: usize,
) {
    if depth >= 64 || archive.is_frontend_private_path(logic_path) || !col.visited_logic.insert(logic_path.to_string()) {
        return;
    }
    if let Some(code) = archive.read_text(logic_path).map(str::to_string) {
        let processed = inline_logic_imports(&code, logic_path, Some(archive), col, depth + 1);
        col.logic_code.push_str(&processed);
        col.logic_code.push('\n');
    }
}

/// Inline relative `import './sub.logic'` or `import { ... } from './sub.logic'` statements inside `.logic` files.
fn inline_logic_imports(
    code: &str,
    base_path: &str,
    archive: Option<&ContainerArchive>,
    col: &mut CompileCollector,
    depth: usize,
) -> String {
    let mut out = String::with_capacity(code.len());
    for line in code.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("import ") && (trimmed.contains(".logic") || trimmed.contains(".js")) {
            if let Some(spec) = extract_quoted_spec(trimmed) {
                if spec.starts_with('.') {
                    if let Some(arch) = archive {
                        if let Some(resolved) = arch.resolve_frontend_path(&spec, base_path) {
                            if !arch.is_frontend_private_path(&resolved) {
                                load_logic_recursive(&resolved, arch, col, depth + 1);
                            }
                            continue;
                        }
                    }
                }
            }
        }
        // Strip top-level `export ` prefix if a helper `.logic` file uses `export function`
        if let Some(rest) = trimmed.strip_prefix("export ") {
            if rest.starts_with("function ")
                || rest.starts_with("async function ")
                || rest.starts_with("const ")
                || rest.starts_with("let ")
                || rest.starts_with("var ")
                || rest.starts_with("class ")
            {
                out.push_str(rest);
                out.push('\n');
                continue;
            }
        }
        out.push_str(line);
        out.push('\n');
    }
    out
}

fn extract_quoted_spec(line: &str) -> Option<String> {
    for q in ['"', '\''] {
        if let Some(s) = line.rfind(q) {
            if let Some(a) = line[..s].rfind(q) {
                return Some(line[a + 1..s].to_string());
            }
        }
    }
    None
}

/// Strip `// ...` single-line comments in `.ui` markup safely without corrupting quotes,
/// apostrophes in HTML text nodes, or `https://` URLs.
fn strip_ui_line_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut i = 0;
    let mut in_quote: Option<u8> = None;
    let mut in_tag = false;
    let mut expr_depth = 0usize;

    while i < len {
        let b = bytes[i];
        if let Some(q) = in_quote {
            if b == b'\\' && i + 1 < len {
                out.push(b as char);
                let ch = src[i + 1..].chars().next().unwrap();
                out.push(ch);
                i += 1 + ch.len_utf8();
                continue;
            }
            if b == q || b == b'\n' {
                in_quote = None;
            }
            let ch = src[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
            continue;
        }
        if (in_tag || expr_depth > 0) && (b == b'"' || b == b'\'' || b == b'`') {
            in_quote = Some(b);
            out.push(b as char);
            i += 1;
            continue;
        }
        if expr_depth == 0 {
            if b == b'<' && bytes.get(i + 1).is_some_and(|n| n.is_ascii_alphabetic() || *n == b'/' || *n == b'!') {
                in_tag = true;
            } else if b == b'>' && in_tag {
                in_tag = false;
            }
        }
        if b == b'{' {
            expr_depth += 1;
        } else if b == b'}' && expr_depth > 0 {
            expr_depth -= 1;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            let prev = if i > 0 { bytes[i - 1] } else { b'\n' };
            if prev != b':' {
                while i < len && bytes[i] != b'\n' {
                    i += 1;
                }
                continue;
            }
        }
        let ch = src[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn extract_import_tag(src: &str) -> Option<(String, String, String)> {
    let lower = src.to_ascii_lowercase();
    let mut search_from = 0usize;
    while let Some(rel) = lower[search_from..].find("<import") {
        let start = search_from + rel;
        let after = start + 7;
        if !src[after..]
            .chars()
            .next()
            .is_some_and(|c| c.is_ascii_whitespace())
        {
            search_from = after;
            continue;
        }
        let gt = src[after..].find('>')? + after;
        let raw_attrs = src[after..gt].trim().trim_end_matches('/').trim().to_string();
        return Some((
            src[..start].to_string(),
            raw_attrs,
            src[gt + 1..].to_string(),
        ));
    }
    None
}

fn parse_import_attrs(attrs: &str) -> Option<(String, String)> {
    let from = extract_attr(attrs, "from")?;
    let name = attrs
        .split_whitespace()
        .next()?
        .trim_matches(|c| c == '{' || c == '}' || c == ',')
        .to_string();
    if name.is_empty() || name.eq_ignore_ascii_case("from") {
        return None;
    }
    Some((name, from))
}

fn extract_tag_block(src: &str, tag: &str) -> Option<(String, (String, String), String)> {
    let lower = src.to_ascii_lowercase();
    let needle = format!("<{tag}");
    let mut search_from = 0;
    while let Some(rel) = lower[search_from..].find(&needle) {
        let start = search_from + rel;
        let after_name = start + needle.len();
        if let Some(ch) = src[after_name..].chars().next() {
            if ch.is_ascii_alphanumeric() || ch == '-' || ch == '_' {
                search_from = after_name;
                continue;
            }
        }
        let gt = {
            let b = src.as_bytes();
            let mut k = after_name;
            let mut quote: u8 = 0;
            let mut found_gt = None;
            while k < b.len() {
                let c = b[k];
                if quote != 0 {
                    if c == b'\\' && k + 1 < b.len() {
                        k += 2;
                        continue;
                    }
                    if c == quote {
                        quote = 0;
                    }
                } else if c == b'"' || c == b'\'' {
                    quote = c;
                } else if c == b'>' {
                    found_gt = Some(k);
                    break;
                }
                k += 1;
            }
            found_gt?
        };
        let attrs = src[after_name..gt].trim().to_string();
        if attrs.ends_with('/') {
            let clean_attrs = attrs.trim_end_matches('/').trim().to_string();
            return Some((
                src[..start].to_string(),
                (clean_attrs, String::new()),
                src[gt + 1..].to_string(),
            ));
        }
        let (close_pos, close_end) = if tag == "logic" || tag == "style" {
            find_raw_block_close_span(src, gt + 1, tag)?
        } else {
            let close_pat = format!("</{tag}");
            let mut scan = gt + 1;
            let mut found = None;
            while let Some(rel_c) = lower[scan..].find(&close_pat) {
                let c_pos = scan + rel_c;
                let mut k = c_pos + close_pat.len();
                let b = src.as_bytes();
                while k < b.len() && b[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < b.len() && b[k] == b'>' {
                    found = Some((c_pos, k + 1));
                    break;
                }
                scan = c_pos + close_pat.len();
            }
            found?
        };
        let body = src[gt + 1..close_pos].to_string();
        return Some((
            src[..start].to_string(),
            (attrs, body),
            src[close_end..].to_string(),
        ));
    }
    None
}

fn extract_attr(attrs: &str, key: &str) -> Option<String> {
    let needle = format!("{key}=");
    let mut search_from = 0usize;
    let pos = loop {
        let rel = attrs[search_from..].find(&needle)?;
        let idx = search_from + rel;
        let boundary_ok = idx == 0
            || !attrs.as_bytes()[idx - 1].is_ascii_alphanumeric()
                && attrs.as_bytes()[idx - 1] != b'-'
                && attrs.as_bytes()[idx - 1] != b'_';
        if boundary_ok {
            break idx;
        }
        search_from = idx + needle.len();
        if search_from >= attrs.len() {
            return None;
        }
    };
    let rest = attrs[pos + needle.len()..].trim_start();
    let q = rest.chars().next()?;
    if q == '"' || q == '\'' {
        let end = rest[1..].find(q)?;
        Some(rest[1..1 + end].to_string())
    } else {
        Some(rest.split_whitespace().next()?.to_string())
    }
}

#[derive(Debug)]
enum UiNode {
    Element {
        tag: String,
        cond: Option<String>,
        attrs: Vec<(String, AttrVal)>,
        events: Vec<(String, String)>,
        bind: Option<String>,
        children: Vec<UiNode>,
    },
    Text(String),
    Expr(String),
    If {
        branches: Vec<(String, Vec<UiNode>)>,
        else_branch: Vec<UiNode>,
    },
    Each {
        item: String,
        index: Option<String>,
        list: String,
        key_expr: Option<String>,
        body: Vec<UiNode>,
        empty: Vec<UiNode>,
    },
}

#[derive(Debug)]
enum AttrVal {
    Str(String),
    Expr(String),
}

fn decode_ui_entities(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'&' {
            let search_end = (i + 12).min(bytes.len());
            if let Some(semi) = bytes[i..search_end].iter().position(|&b| b == b';') {
                if semi <= 10 {
                    let ent = &s[i + 1..i + semi];
                    let decoded = match ent {
                        "amp" => Some("&".to_string()),
                        "lt" => Some("<".to_string()),
                        "gt" => Some(">".to_string()),
                        "quot" => Some("\"".to_string()),
                        "apos" | "#39" => Some("'".to_string()),
                        "nbsp" => Some("\u{00A0}".to_string()),
                        "mdash" => Some("\u{2014}".to_string()),
                        "ndash" => Some("\u{2013}".to_string()),
                        "hellip" => Some("\u{2026}".to_string()),
                        "times" => Some("\u{00D7}".to_string()),
                        "copy" => Some("\u{00A9}".to_string()),
                        _ if ent.starts_with("#x") || ent.starts_with("#X") => {
                            u32::from_str_radix(&ent[2..], 16)
                                .ok()
                                .and_then(char::from_u32)
                                .map(|c| c.to_string())
                        }
                        _ if ent.starts_with('#') => ent[1..]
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
        }
        let ch = s[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn can_precede_regex(prev_sig: Option<u8>) -> bool {
    matches!(
        prev_sig,
        None | Some(b'(' | b'[' | b'{' | b',' | b';' | b':' | b'?' | b'=' | b'!' | b'&' | b'|' | b'^' | b'~' | b'+' | b'-' | b'*' | b'%' | b'<' | b'>')
    )
}

fn try_skip_regex_literal(bytes: &[u8], start: usize) -> Option<usize> {
    if bytes.get(start) != Some(&b'/') {
        return None;
    }
    let next = *bytes.get(start + 1)?;
    if next == b'/' || next == b'*' || next == b'\n' || next == b'\r' {
        return None;
    }
    let mut i = start + 1;
    let mut in_class = false;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'\n' || b == b'\r' {
            return None;
        }
        if b == b'\\' {
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b'[' {
            in_class = true;
        } else if b == b']' {
            in_class = false;
        } else if b == b'/' && !in_class {
            i += 1;
            while i < bytes.len() && bytes[i].is_ascii_alphabetic() {
                i += 1;
            }
            return Some(i);
        }
        i += 1;
    }
    None
}

fn is_likely_invalid_js_expr(expr: &str) -> bool {
    let t = expr.trim();
    if t.is_empty() {
        return false;
    }
    let bytes = t.as_bytes();
    let mut i = 0usize;
    let mut depth_p = 0i32;
    let mut depth_k = 0i32;
    let mut depth_b = 0i32;
    let mut prev_sig: Option<u8> = None;
    while i < bytes.len() {
        let b = bytes[i];
        if b == b'"' || b == b'\'' || b == b'`' {
            let q = b;
            i += 1;
            let mut closed = false;
            while i < bytes.len() {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(bytes.len());
                } else if bytes[i] == q {
                    i += 1;
                    closed = true;
                    break;
                } else {
                    i += 1;
                }
            }
            if !closed {
                return true;
            }
            prev_sig = Some(q);
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'/') {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if b == b'/' && bytes.get(i + 1) == Some(&b'*') {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            continue;
        }
        if b == b'/' && can_precede_regex(prev_sig) {
            if let Some(after_re) = try_skip_regex_literal(bytes, i) {
                i = after_re;
                prev_sig = Some(b'/');
                continue;
            }
        }
        match b {
            b'(' => depth_p += 1,
            b')' => {
                depth_p -= 1;
                if depth_p < 0 {
                    return true;
                }
            }
            b'[' => depth_k += 1,
            b']' => {
                depth_k -= 1;
                if depth_k < 0 {
                    return true;
                }
            }
            b'{' => depth_b += 1,
            b'}' => {
                depth_b -= 1;
                if depth_b < 0 {
                    return true;
                }
            }
            _ => {}
        }
        if !b.is_ascii_whitespace() {
            prev_sig = Some(b);
        }
        i += 1;
    }
    if depth_p != 0 || depth_k != 0 || depth_b != 0 {
        return true;
    }
    let last = *bytes.last().unwrap();
    let prev = if bytes.len() >= 2 { Some(bytes[bytes.len() - 2]) } else { None };
    match last {
        b'+' => prev != Some(b'+'),
        b'-' => prev != Some(b'-'),
        b'.' => !prev.is_some_and(|p| p.is_ascii_digit()),
        b'*' | b'%' | b'=' | b'&' | b'|' | b'^' | b'?' | b':' | b',' => true,
        _ => false,
    }
}

fn parse_ui_template_with_diagnostics(
    src: &str,
    ui_path: &str,
    diagnostics: &mut Vec<String>,
) -> Vec<UiNode> {
    let mut p = UiParser {
        src,
        bytes: src.as_bytes(),
        pos: 0,
        depth: 0,
        open_tags: Vec::new(),
        ui_path,
        diagnostics,
    };
    p.parse_nodes(None, None)
}

const MAX_UI_DEPTH: usize = 128;

struct UiParser<'a, 'd> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
    open_tags: Vec<String>,
    ui_path: &'a str,
    diagnostics: &'d mut Vec<String>,
}

impl<'a, 'd> UiParser<'a, 'd> {
    fn line_col(&self, offset: usize) -> (usize, usize) {
        let clamped = offset.min(self.bytes.len());
        let mut line = 1usize;
        let mut last_nl = 0usize;
        for (idx, &b) in self.bytes[..clamped].iter().enumerate() {
            if b == b'\n' {
                line += 1;
                last_nl = idx + 1;
            }
        }
        let col = clamped.saturating_sub(last_nl) + 1;
        (line, col)
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn read_balanced_braces_checked(&mut self) -> (String, bool) {
        if self.bytes.get(self.pos) != Some(&b'{') {
            return (String::new(), false);
        }
        self.pos += 1;
        let start = self.pos;
        let mut depth = 1usize;
        let mut prev_sig: Option<u8> = None;
        let mut tpl_brace_depths: Vec<usize> = Vec::new();
        while self.pos < self.bytes.len() && depth > 0 {
            let b = self.bytes[self.pos];
            if b == b'"' || b == b'\'' {
                let q = b;
                self.pos += 1;
                while self.pos < self.bytes.len() {
                    if self.bytes[self.pos] == b'\\' {
                        self.pos = (self.pos + 2).min(self.bytes.len());
                    } else if self.bytes[self.pos] == q {
                        self.pos += 1;
                        break;
                    } else {
                        self.pos += 1;
                    }
                }
                prev_sig = Some(q);
                continue;
            }
            if b == b'`' {
                self.pos += 1;
                while self.pos < self.bytes.len() {
                    if self.bytes[self.pos] == b'\\' {
                        self.pos = (self.pos + 2).min(self.bytes.len());
                    } else if self.bytes[self.pos] == b'$'
                        && self.pos + 1 < self.bytes.len()
                        && self.bytes[self.pos + 1] == b'{'
                    {
                        self.pos += 2;
                        tpl_brace_depths.push(depth);
                        depth += 1;
                        prev_sig = Some(b'{');
                        break;
                    } else if self.bytes[self.pos] == b'`' {
                        self.pos += 1;
                        prev_sig = Some(b'`');
                        break;
                    } else {
                        self.pos += 1;
                    }
                }
                continue;
            }
            if b == b'/' && self.pos + 1 < self.bytes.len() && self.bytes[self.pos + 1] == b'/' {
                self.pos += 2;
                while self.pos < self.bytes.len() && self.bytes[self.pos] != b'\n' {
                    self.pos += 1;
                }
                continue;
            }
            if b == b'/' && self.pos + 1 < self.bytes.len() && self.bytes[self.pos + 1] == b'*' {
                self.pos += 2;
                while self.pos + 1 < self.bytes.len()
                    && !(self.bytes[self.pos] == b'*' && self.bytes[self.pos + 1] == b'/')
                {
                    self.pos += 1;
                }
                self.pos = (self.pos + 2).min(self.bytes.len());
                continue;
            }
            if b == b'/' && can_precede_regex(prev_sig) {
                if let Some(after_re) = try_skip_regex_literal(self.bytes, self.pos) {
                    self.pos = after_re;
                    prev_sig = Some(b'/');
                    continue;
                }
            }
            if b == b'{' {
                depth += 1;
            } else if b == b'}' {
                depth -= 1;
                if depth == 0 {
                    let inner = self.src[start..self.pos].to_string();
                    self.pos += 1;
                    return (inner, true);
                }
                if tpl_brace_depths.last() == Some(&depth) {
                    tpl_brace_depths.pop();
                    self.pos += 1;
                    // Resume scanning the enclosing template literal text after `${...}` closes
                    while self.pos < self.bytes.len() {
                        if self.bytes[self.pos] == b'\\' {
                            self.pos = (self.pos + 2).min(self.bytes.len());
                        } else if self.bytes[self.pos] == b'$'
                            && self.pos + 1 < self.bytes.len()
                            && self.bytes[self.pos + 1] == b'{'
                        {
                            self.pos += 2;
                            tpl_brace_depths.push(depth);
                            depth += 1;
                            prev_sig = Some(b'{');
                            break;
                        } else if self.bytes[self.pos] == b'`' {
                            self.pos += 1;
                            prev_sig = Some(b'`');
                            break;
                        } else {
                            self.pos += 1;
                        }
                    }
                    continue;
                }
            }
            if !b.is_ascii_whitespace() {
                prev_sig = Some(b);
            }
            self.pos += 1;
        }
        (self.src[start..self.pos].to_string(), false)
    }

    fn read_balanced_braces(&mut self) -> String {
        self.read_balanced_braces_checked().0
    }

    fn read_balanced_parens(&mut self) -> String {
        self.skip_ws();
        if self.bytes.get(self.pos) != Some(&b'(') {
            return String::new();
        }
        self.pos += 1;
        let start = self.pos;
        let mut depth = 1usize;
        let mut prev_sig: Option<u8> = Some(b'(');
        while self.pos < self.bytes.len() && depth > 0 {
            let b = self.bytes[self.pos];
            if b == b'"' || b == b'\'' || b == b'`' {
                let q = b;
                self.pos += 1;
                while self.pos < self.bytes.len() {
                    if self.bytes[self.pos] == b'\\' {
                        self.pos = (self.pos + 2).min(self.bytes.len());
                    } else if self.bytes[self.pos] == q {
                        self.pos += 1;
                        break;
                    } else {
                        self.pos += 1;
                    }
                }
                prev_sig = Some(q);
                continue;
            }
            if b == b'/' && can_precede_regex(prev_sig) {
                if let Some(after_re) = try_skip_regex_literal(self.bytes, self.pos) {
                    self.pos = after_re;
                    prev_sig = Some(b'/');
                    continue;
                }
            }
            if !b.is_ascii_whitespace() {
                prev_sig = Some(b);
            }
            match b {
                b'(' => depth += 1,
                b')' => {
                    depth -= 1;
                    if depth == 0 {
                        let inner = self.src[start..self.pos].to_string();
                        self.pos += 1;
                        return inner;
                    }
                }
                _ => {}
            }
            self.pos += 1;
        }
        self.src[start..self.pos].to_string()
    }

    fn starts_directive(s: &str, name: &str) -> bool {
        s.starts_with(name)
            && s[name.len()..]
                .chars()
                .next()
                .map(|c| !c.is_ascii_alphanumeric() && c != '_')
                .unwrap_or(true)
    }

    fn parse_nodes(&mut self, stop_tag: Option<&str>, stop_tag_offset: Option<usize>) -> Vec<UiNode> {
        let mut out = Vec::new();
        while self.pos < self.bytes.len() {
            let tail = &self.src[self.pos..];
            if Self::starts_directive(tail, "#end")
                || Self::starts_directive(tail, "#elseif")
                || Self::starts_directive(tail, "#elif")
                || Self::starts_directive(tail, "#else")
                || Self::starts_directive(tail, "#empty")
            {
                break;
            }

            // `#if (cond) ... [#elseif (cond) ...] [#else ...] #end`
            if Self::starts_directive(tail, "#if") {
                self.pos += 3;
                let cond = self.read_balanced_parens();
                if self.depth >= MAX_UI_DEPTH {
                    continue;
                }
                self.depth += 1;
                let mut branches = vec![(cond, self.parse_nodes(None, None))];
                let mut else_branch = Vec::new();
                loop {
                    let rem = &self.src[self.pos..];
                    if Self::starts_directive(rem, "#elseif") {
                        self.pos += 7;
                        let c2 = self.read_balanced_parens();
                        branches.push((c2, self.parse_nodes(None, None)));
                    } else if Self::starts_directive(rem, "#elif") {
                        self.pos += 5;
                        let c2 = self.read_balanced_parens();
                        branches.push((c2, self.parse_nodes(None, None)));
                    } else if Self::starts_directive(rem, "#else") {
                        self.pos += 5;
                        else_branch = self.parse_nodes(None, None);
                        break;
                    } else {
                        break;
                    }
                }
                self.depth -= 1;
                if Self::starts_directive(&self.src[self.pos..], "#end") {
                    self.pos += 4;
                }
                out.push(UiNode::If {
                    branches,
                    else_branch,
                });
                continue;
            }

            // `#each (item[, idx] in list) [key={...}] ... [#empty ...] #end`
            if Self::starts_directive(tail, "#each") {
                self.pos += 5;
                let spec = self.read_balanced_parens();
                let saved = self.pos;
                self.skip_ws();
                let mut key_expr = None;
                if self.src[self.pos..].starts_with("key=") {
                    self.pos += 4;
                    if self.bytes.get(self.pos) == Some(&b'{') {
                        key_expr = Some(self.read_balanced_braces());
                    }
                } else {
                    self.pos = saved;
                }
                let (lhs, list) = spec
                    .split_once(" in ")
                    .map(|(a, b)| (a.trim(), b.trim().to_string()))
                    .unwrap_or(("item", "[]".into()));
                let clean_lhs = lhs.trim_start_matches('(').trim_end_matches(')').trim();
                let (raw_item, raw_index) = if let Some((a, b)) = clean_lhs.split_once(',') {
                    (a.trim(), Some(b.trim()))
                } else {
                    (clean_lhs, None)
                };
                let item = if is_valid_js_ident(raw_item) {
                    raw_item.to_string()
                } else {
                    "item".to_string()
                };
                let index = raw_index
                    .filter(|s| is_valid_js_ident(s))
                    .map(str::to_string);
                if self.depth >= MAX_UI_DEPTH {
                    continue;
                }
                self.depth += 1;
                let body = self.parse_nodes(None, None);
                let mut empty = Vec::new();
                if Self::starts_directive(&self.src[self.pos..], "#empty") {
                    self.pos += 6;
                    empty = self.parse_nodes(None, None);
                }
                self.depth -= 1;
                if Self::starts_directive(&self.src[self.pos..], "#end") {
                    self.pos += 4;
                }
                out.push(UiNode::Each {
                    item,
                    index,
                    list,
                    key_expr,
                    body,
                    empty,
                });
                continue;
            }

            // Closing tag (safe for unclosed `</` or multi-byte `</é` at EOF)
            if tail.starts_with("</") {
                let (name_end, end_gt) = match tail.find('>') {
                    Some(o) => (o, self.pos + o + 1),
                    None => (tail.len(), self.bytes.len()),
                };
                let name = tail[2..name_end].trim();
                if stop_tag == Some(name) {
                    self.pos = end_gt;
                    break;
                }
                if self.open_tags.iter().any(|t| t == name) {
                    // Belongs to an open ancestor; let that ancestor consume it cleanly.
                    break;
                }
                // Stray/unmatched closing tag: record diagnostic and skip instead of truncating the document.
                let (line, col) = self.line_col(self.pos);
                self.diagnostics.push(format!(
                    "{}, line {}, column {}: Unexpected closing tag: </{}>",
                    self.ui_path, line, col, name
                ));
                self.pos = end_gt;
                continue;
            }

            // HTML Comment
            if tail.starts_with("<!--") {
                let end = tail
                    .find("-->")
                    .map(|o| self.pos + o + 3)
                    .unwrap_or(self.bytes.len());
                self.pos = end;
                continue;
            }

            // Start tag
            if self.bytes[self.pos] == b'<' {
                if let Some(el) = self.parse_element() {
                    out.push(el);
                    continue;
                }
            }

            // `{expr}` interpolation
            if self.bytes[self.pos] == b'{' {
                let expr_offset = self.pos;
                let (expr, closed) = self.read_balanced_braces_checked();
                let trimmed = expr.trim();
                if !closed {
                    if let Some(tag) = stop_tag {
                        let (line, col) = self.line_col(stop_tag_offset.unwrap_or(expr_offset));
                        self.diagnostics.push(format!(
                            "{}, line {}, column {}: Unclosed tag: <{}>",
                            self.ui_path, line, col, tag
                        ));
                    } else {
                        let (line, col) = self.line_col(expr_offset);
                        self.diagnostics.push(format!(
                            "{}, line {}, column {}: Unclosed expression",
                            self.ui_path, line, col
                        ));
                    }
                    break;
                }
                if !trimmed.is_empty() && !trimmed.starts_with("/*") {
                    if is_likely_invalid_js_expr(trimmed) {
                        let (line, col) = self.line_col(expr_offset);
                        self.diagnostics.push(format!(
                            "{}, line {}, column {}: Invalid expression: {}",
                            self.ui_path, line, col, trimmed
                        ));
                    } else {
                        out.push(UiNode::Expr(expr));
                    }
                }
                continue;
            }

            // Plain text up to `<`, `{`, or `#if`/`#each`/`#else`/`#elseif`/`#empty`/`#end`
            let start = self.pos;
            while self.pos < self.bytes.len() {
                let b = self.bytes[self.pos];
                if b == b'<' || b == b'{' {
                    break;
                }
                if b == b'#' {
                    let t = &self.src[self.pos..];
                    if Self::starts_directive(t, "#if")
                        || Self::starts_directive(t, "#each")
                        || Self::starts_directive(t, "#elseif")
                        || Self::starts_directive(t, "#elif")
                        || Self::starts_directive(t, "#else")
                        || Self::starts_directive(t, "#empty")
                        || Self::starts_directive(t, "#end")
                    {
                        break;
                    }
                }
                self.pos += 1;
            }
            let text = &self.src[start..self.pos];
            if !text.trim().is_empty() || (!text.contains('\n') && !text.is_empty()) {
                out.push(UiNode::Text(decode_ui_entities(text)));
            }
        }
        out
    }

    fn parse_element(&mut self) -> Option<UiNode> {
        self.pos += 1; // '<'
        let nstart = self.pos;
        while self.pos < self.bytes.len()
            && !self.bytes[self.pos].is_ascii_whitespace()
            && !matches!(self.bytes[self.pos], b'>' | b'/')
        {
            self.pos += 1;
        }
        let raw_tag = self.src[nstart..self.pos].to_string();
        if raw_tag.is_empty() {
            return None;
        }
        let mut cond = None;
        let mut each_list = None;
        let mut each_as: Option<AttrVal> = None;
        let mut each_index: Option<AttrVal> = None;
        let mut attrs = Vec::new();
        let mut events = Vec::new();
        let mut bind = None;
        let mut self_closing = false;

        loop {
            self.skip_ws();
            if self.pos >= self.bytes.len() {
                break;
            }
            if self.bytes[self.pos] == b'>' {
                self.pos += 1;
                break;
            }
            if self.bytes[self.pos] == b'/' && self.bytes.get(self.pos + 1) == Some(&b'>') {
                self.pos += 2;
                self_closing = true;
                break;
            }
            let astart = self.pos;
            while self.pos < self.bytes.len()
                && !self.bytes[self.pos].is_ascii_whitespace()
                && !matches!(self.bytes[self.pos], b'=' | b'>' | b'/')
            {
                self.pos += 1;
            }
            let aname = self.src[astart..self.pos].to_string();
            if aname.is_empty() {
                self.pos += 1;
                continue;
            }
            self.skip_ws();
            let aval = if self.bytes.get(self.pos) == Some(&b'=') {
                self.pos += 1;
                self.skip_ws();
                match self.bytes.get(self.pos) {
                    Some(&b'"') | Some(&b'\'') => {
                        let q = self.bytes[self.pos];
                        self.pos += 1;
                        let mut v = String::new();
                        while self.pos < self.bytes.len() && self.bytes[self.pos] != q {
                            if self.bytes[self.pos] == b'\\' && self.pos + 1 < self.bytes.len() {
                                let next = self.bytes[self.pos + 1];
                                if next == q || next == b'\\' {
                                    v.push(next as char);
                                    self.pos += 2;
                                    continue;
                                }
                            }
                            let ch = self.src[self.pos..].chars().next().unwrap();
                            v.push(ch);
                            self.pos += ch.len_utf8();
                        }
                        if self.pos < self.bytes.len() {
                            self.pos += 1;
                        }
                        AttrVal::Str(decode_ui_entities(&v))
                    }
                    Some(&b'{') => AttrVal::Expr(self.read_balanced_braces()),
                    _ => {
                        // Unquoted token (`direction=vertical`, `gap=lg`, `@click=toggleTheme`)
                        let vs = self.pos;
                        while self.pos < self.bytes.len()
                            && !self.bytes[self.pos].is_ascii_whitespace()
                            && !matches!(self.bytes[self.pos], b'>' | b'/')
                        {
                            self.pos += 1;
                        }
                        AttrVal::Str(self.src[vs..self.pos].to_string())
                    }
                }
            } else {
                AttrVal::Expr("true".into())
            };

            if aname == "if" {
                let (AttrVal::Expr(c) | AttrVal::Str(c)) = aval;
                cond = Some(c.trim().to_string());
            } else if aname == "each" {
                let (AttrVal::Expr(l) | AttrVal::Str(l)) = aval;
                each_list = Some(l.trim().to_string());
            } else if aname == "as" {
                each_as = Some(aval);
            } else if aname == "index" {
                each_index = Some(aval);
            } else if aname == ":bind" {
                let (AttrVal::Expr(v) | AttrVal::Str(v)) = aval;
                bind = Some(v.trim().to_string());
            } else if let Some(ev) = aname.strip_prefix('@') {
                let (AttrVal::Expr(code) | AttrVal::Str(code)) = aval;
                events.push((ev.to_string(), code.trim().to_string()));
            } else {
                attrs.push((aname, aval));
            }
        }

        if each_list.is_none() {
            if let Some(a) = each_as.take() {
                attrs.push(("as".to_string(), a));
            }
            if let Some(i) = each_index.take() {
                attrs.push(("index".to_string(), i));
            }
        }

        let void_html = matches!(
            raw_tag.to_ascii_lowercase().as_str(),
            "area" | "base" | "br" | "col" | "embed" | "hr" | "img" | "input" | "link" | "meta" | "param" | "source" | "track" | "wbr"
        );
        let children = if self_closing || void_html || self.depth >= MAX_UI_DEPTH {
            Vec::new()
        } else {
            self.depth += 1;
            self.open_tags.push(raw_tag.clone());
            let ch = self.parse_nodes(Some(&raw_tag), Some(nstart));
            self.open_tags.pop();
            self.depth -= 1;
            ch
        };

        let elem = UiNode::Element {
            tag: raw_tag,
            cond,
            attrs,
            events,
            bind,
            children,
        };
        if let Some(list_raw) = each_list {
            let clean_ident = |val: Option<AttrVal>| -> Option<String> {
                match val {
                    Some(AttrVal::Str(s) | AttrVal::Expr(s)) => {
                        let t = s.trim().trim_matches('"').trim_matches('\'').trim();
                        if is_valid_js_ident(t) {
                            Some(t.to_string())
                        } else {
                            None
                        }
                    }
                    None => None,
                }
            };
            let (item_from_in, list) = if let Some((lhs, rhs)) = list_raw.split_once(" in ") {
                let lhs_t = lhs.trim();
                if is_valid_js_ident(lhs_t) {
                    (Some(lhs_t.to_string()), rhs.trim().to_string())
                } else {
                    (None, list_raw)
                }
            } else {
                (None, list_raw)
            };
            let item = clean_ident(each_as)
                .or(item_from_in)
                .unwrap_or_else(|| "item".to_string());
            let index = clean_ident(each_index);
            return Some(UiNode::Each {
                item,
                index,
                list,
                key_expr: None,
                body: vec![elem],
                empty: Vec::new(),
            });
        }
        Some(elem)
    }
}

fn to_on_prop(ev: &str) -> String {
    let mut chars = ev.chars();
    match chars.next() {
        Some(first) => format!("on{}{}", first.to_ascii_uppercase(), chars.as_str()),
        None => "onClick".to_string(),
    }
}

fn is_react_event_prop(k: &str) -> bool {
    k.starts_with("on")
        && k.len() > 2
        && k.as_bytes()[2].is_ascii_uppercase()
}

fn emit_nodes_expr(nodes: &[UiNode], components: &BTreeSet<String>) -> String {
    if nodes.is_empty() {
        return "null".to_string();
    }
    let parts: Vec<String> = nodes
        .iter()
        .map(|n| emit_node_expr(n, components))
        .collect();
    if parts.len() == 1 {
        parts.into_iter().next().unwrap()
    } else {
        format!("[{}]", parts.join(", "))
    }
}

fn emit_node_expr(node: &UiNode, components: &BTreeSet<String>) -> String {
    match node {
        UiNode::Text(t) => serde_json::to_string(t).unwrap(),
        UiNode::Expr(e) => format!("({e})"),
        UiNode::If {
            branches,
            else_branch,
        } => {
            let mut expr = emit_nodes_expr(else_branch, components);
            for (cond, body) in branches.iter().rev() {
                let then_js = emit_nodes_expr(body, components);
                expr = format!("(({cond}) ? ({then_js}) : ({expr}))");
            }
            expr
        }
        UiNode::Each {
            item,
            index,
            list,
            key_expr,
            body,
            empty,
        } => {
            let idx_param = index.as_deref().unwrap_or("__idx");
            let body_js = emit_nodes_expr(body, components);
            let empty_js = emit_nodes_expr(empty, components);
            let item_wrapped = if let Some(ke) = key_expr {
                format!(
                    "__h(globalThis.__softnFragment, {{ key: ({ke}) }}, {body_js})"
                )
            } else {
                body_js
            };
            format!(
                "((function(){{ const __l = ({list}) || []; if (__l.length === 0) return {empty_js}; return __l.map(function({item}, {idx_param}) {{ return {item_wrapped}; }}); }})())"
            )
        }
        UiNode::Element {
            tag,
            cond,
            attrs,
            events,
            bind,
            children,
        } => {
            if tag == "slot" {
                let fallback = if children.is_empty() {
                    "null".to_string()
                } else {
                    emit_nodes_expr(children, components)
                };
                return format!(
                    "(typeof __props !== 'undefined' && __props && __props.children != null && (!Array.isArray(__props.children) || __props.children.length > 0) ? __props.children : {fallback})"
                );
            }
            let tag_js = if components.contains(tag) {
                format!("__ui_comp_{tag}")
            } else {
                serde_json::to_string(tag).unwrap()
            };

            let mut prop_parts: Vec<String> = Vec::new();
            for (k, v) in attrs {
                let val_js = match v {
                    AttrVal::Str(s) => serde_json::to_string(s).unwrap(),
                    AttrVal::Expr(e) => {
                        if is_react_event_prop(k) {
                            format!("__wrapEv(({e}))")
                        } else {
                            format!("({e})")
                        }
                    }
                };
                prop_parts.push(format!("{}: {val_js}", serde_json::to_string(k).unwrap()));
            }

            let mut bind_handler: Option<(&'static str, String)> = None;
            if let Some(bvar) = bind {
                let is_input_checkbox = tag == "input"
                    && attrs.iter().any(|(k, v)| {
                        k == "type" && matches!(v, AttrVal::Str(s) if s.eq_ignore_ascii_case("checkbox"))
                    });
                let is_input_radio = tag == "input"
                    && attrs.iter().any(|(k, v)| {
                        k == "type" && matches!(v, AttrVal::Str(s) if s.eq_ignore_ascii_case("radio"))
                    });
                let is_bool_ctrl = matches!(tag.as_str(), "Switch" | "Checkbox") || is_input_checkbox;
                if is_input_radio {
                    let radio_val = attrs.iter().find(|(k, _)| k == "value").map(|(_, v)| match v {
                        AttrVal::Str(s) => serde_json::to_string(s).unwrap(),
                        AttrVal::Expr(e) => format!("({e})"),
                    });
                    if let Some(rv) = radio_val {
                        prop_parts.push(format!("\"checked\": (({bvar}) === {rv})"));
                    } else {
                        prop_parts.push(format!("\"checked\": Boolean({bvar})"));
                    }
                } else if is_bool_ctrl {
                    prop_parts.push(format!("\"checked\": ({bvar})"));
                } else {
                    prop_parts.push(format!("\"value\": ({bvar})"));
                }
                let assign_stmt = if is_safe_bind_lvalue(bvar) {
                    format!("{bvar} = __v;")
                } else {
                    String::new()
                };
                let bind_body = format!(
                    "const __v = __ev && __ev.target ? (__ev.target.type === 'checkbox' ? __ev.target.checked : __ev.target.value) : (__ev && __ev.value !== undefined ? __ev.value : __ev); {assign_stmt} __renderUi();"
                );
                let bind_ev = if is_bool_ctrl
                    || is_input_radio
                    || matches!(tag.as_str(), "Select" | "select" | "Controls" | "DPad")
                {
                    "onChange"
                } else {
                    "onInput"
                };
                bind_handler = Some((bind_ev, bind_body));
            }

            let mut bind_chained = false;
            for (ev, code) in events {
                let on_key = to_on_prop(ev);
                let ev_lower = ev.to_ascii_lowercase();
                let is_move_ev = matches!(
                    ev_lower.as_str(),
                    "pointermove"
                        | "mousemove"
                        | "hover"
                        | "pointerenter"
                        | "pointerleave"
                        | "mouseenter"
                        | "mouseleave"
                );
                let invoker = if is_move_ev {
                    "__invokeMoveHandler"
                } else {
                    "__invokeHandler"
                };
                let is_bare_ident = !code.is_empty()
                    && code
                        .chars()
                        .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '$');
                let user_body = if is_bare_ident {
                    format!("{invoker}({code}, __ev);")
                } else if looks_like_statements(code) {
                    if is_move_ev {
                        format!("try {{ {code} }} catch (__err) {{ try {{ __renderMoveUi(); }} catch (_) {{}} throw __err; }} __renderMoveUi();")
                    } else {
                        format!("try {{ {code} }} catch (__err) {{ __safeRenderUi(); throw __err; }} __renderUi();")
                    }
                } else {
                    format!("let __res; try {{ __res = ({code}); }} catch (__err) {{ __safeRenderUi(); throw __err; }} {invoker}(__res, __ev);")
                };
                let full_body = if let Some((b_ev, ref b_body)) = bind_handler {
                    if on_key == b_ev && !bind_chained {
                        bind_chained = true;
                        format!("{b_body} {user_body}")
                    } else {
                        user_body
                    }
                } else {
                    user_body
                };
                prop_parts.push(format!(
                    "{}: function(__ev) {{ {full_body} }}",
                    serde_json::to_string(&on_key).unwrap()
                ));
            }
            if let Some((b_ev, b_body)) = bind_handler {
                if !bind_chained {
                    prop_parts.push(format!("\"{b_ev}\": function(__ev) {{ {b_body} }}"));
                }
            }

            let props_js = if prop_parts.is_empty() {
                "null".to_string()
            } else {
                format!("{{{}}}", prop_parts.join(", "))
            };

            let el_expr = if children.is_empty() {
                format!("__h({tag_js}, {props_js})")
            } else {
                let kids: Vec<String> = children
                    .iter()
                    .map(|c| emit_node_expr(c, components))
                    .collect();
                format!("__h({tag_js}, {props_js}, {})", kids.join(", "))
            };

            if let Some(c) = cond {
                format!("(({c}) ? ({el_expr}) : null)")
            } else {
                el_expr
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;

    #[test]
    fn compiles_fieldnotes_v1_ui_without_react() {
        let ui = r#"
        // Main component comment
        <logic>
          let count = 0;
          function inc() { count = count + 1; }
        </logic>
        <data><collection name="tasks" as="tasks" /></data>
        <style>.box { padding: 12px; }</style>
        <App>
          <div className="box">
            #if (count > 0)
              <p>Count: {count}</p>
            #else
              <p>Zero</p>
            #end
            <Button variant=primary @click=inc>Add</Button>
          </div>
        </App>"#;
        let compiled = compile_legacy_ui(ui, "ui/main.ui", None);
        assert_eq!(compiled.collections, vec!["tasks"]);
        assert!(compiled.css.contains(".box { padding: 12px; }"));
        assert!(compiled.js.contains("function inc()"));
        assert!(compiled.js.contains("count > 0"));
        assert!(compiled.js.contains("\"variant\": \"primary\""));
        assert!(compiled.js.contains("__invokeHandler(inc, __ev)"));
        assert!(!compiled.js.contains("Main component comment"));
        assert!(!compiled.js.contains("react"));
    }

    #[test]
    fn resolves_multi_file_imports_and_inline_if() {
        let mut files = BTreeMap::new();
        files.insert(
            "manifest.json".to_string(),
            br#"{"name":"ShowcaseTest","main":"ui/main.ui"}"#.to_vec(),
        );
        files.insert(
            "logic/main.logic".to_string(),
            b"let page = 'home'; function go(p) { page = p; }".to_vec(),
        );
        files.insert(
            "ui/Nav.ui".to_string(),
            br#"// Nav bar
            <style>.nav { display: flex; }</style>
            <Stack direction=horizontal gap=md>
              <Button variant=ghost @click={go('charts')}>Charts</Button>
            </Stack>"#
                .to_vec(),
        );
        files.insert(
            "ui/main.ui".to_string(),
            br#"// Main entry
            <logic src="../logic/main.logic" />
            <import Nav from="./Nav.ui" />
            <App>
              <Nav />
              <Card if={page === 'charts'}>
                <Text>Borscht &amp; Banquet &mdash; 100%</Text>
                <LineChart data={[1, 2, 3]} />
              </Card>
            </App>"#
                .to_vec(),
        );
        let archive = ContainerArchive::from_raw_entries("test".into(), files, 500).unwrap();
        let compiled = compile_legacy_ui(
            archive.read_text("ui/main.ui").unwrap(),
            "ui/main.ui",
            Some(&archive),
        );
        assert!(compiled.css.contains(".nav { display: flex; }"));
        assert!(compiled.js.contains("function __ui_comp_Nav(__props)"));
        assert!(compiled.js.contains("__h(__ui_comp_Nav, null)"));
        assert!(compiled.js.contains("page === 'charts'"));
        assert!(compiled.js.contains("function go(p)"));
        assert!(compiled.js.contains("Borscht & Banquet \u{2014} 100%"));
        assert!(!compiled.js.contains("&amp;"));
    }

    #[test]
    fn compiles_inline_element_each_as_loop() {
        let ui = r#"<logic>let segs = [{ id: 1, style: "left:0" }];</logic>
        <div class="map">
          <div class="line" each={segs} as="segment" index="idx" style={segment.style}>{idx}:{segment.id}</div>
        </div>"#;
        let compiled = compile_legacy_ui(ui, "ui/test.ui", None);
        assert!(compiled.js.contains(".map(function(segment, idx)"));
        assert!(compiled.js.contains("segment.style"));
        assert!(!compiled.js.contains("\"each\""));
        assert!(!compiled.js.contains("\"as\""));
    }

    #[test]
    fn handles_title_multistatement_bind_entities_aliases_and_python_detection() {
        let mut files = BTreeMap::new();
        files.insert(
            "manifest.json".to_string(),
            br#"{"name":"My Custom App","main":"ui/main.ui"}"#.to_vec(),
        );
        files.insert(
            "ui/Card.ui".to_string(),
            br#"<div class="card">Hello</div>"#.to_vec(),
        );
        files.insert(
            "logic/helper.py".to_string(),
            b"def greet():\n    return 'hi'\n".to_vec(),
        );
        files.insert(
            "ui/main.ui".to_string(),
            br#"<logic src="../logic/helper.py" />
            <import CardA from="./Card.ui" />
            <import CardB from="./Card.ui" />
            <logic>let items = [{ done: false }]; let x = 0;</logic>
            <App title="Rocks &amp; Minerals">
              <CardA />
              <CardB />
              <button @click={if (x < 5) { x++; }; console.log(x);}>Multi</button>
              #each (item in items)
                <input type="checkbox" :bind={item.done} title="A &amp; B" />
              #end
            </App>"#
                .to_vec(),
        );
        let archive = ContainerArchive::from_raw_entries("test".into(), files, 500).unwrap();
        let compiled = compile_legacy_ui(
            archive.read_text("ui/main.ui").unwrap(),
            "ui/main.ui",
            Some(&archive),
        );
        assert!(compiled.html.contains("<title>Rocks &amp; Minerals</title>"));
        assert!(!compiled.html.contains("SoftN App"));
        assert_eq!(compiled.python_files, vec!["logic/helper.py"]);
        assert!(!compiled.js.contains("def greet"));
        assert!(compiled.js.contains("__ui_comp_CardA(__props)"));
        assert!(compiled.js.contains("item.done = __v;"));
        assert!(compiled.js.contains("\"checked\": (item.done)"));
        assert!(compiled.js.contains("\"onChange\": function(__ev)"));
        assert!(compiled.js.contains("\"title\": \"A & B\""));
        assert!(compiled.js.contains("try { if (x < 5) { x++; }; console.log(x); } catch (__err) { __safeRenderUi(); throw __err; } __renderUi();"));
    }

    #[test]
    fn avoids_tdz_and_handles_scope_aware_declares_props_slot_radio_and_apostrophe_comments() {
        let mut files = BTreeMap::new();
        files.insert(
            "manifest.json".to_string(),
            br#"{"name":"EdgeApp","main":"ui/main.ui"}"#.to_vec(),
        );
        files.insert(
            "ui/Panel.ui".to_string(),
            br#"<section><h2>{props.title}</h2><slot>Default slot</slot></section>"#.to_vec(),
        );
        files.insert(
            "ui/main.ui".to_string(),
            br#"<data><collection name="tasks" as="tasks" /></data>
            <logic>
              // let storage = null;
              function helper() { let audio = 1; return audio; }
              let tasks = [];
              let choice = "a";
            </logic>
            <import Panel from="./Panel.ui" />
            <App>
              <p>Don't break</p> // trailing comment after apostrophe
              <Panel title="Hi" />
              <input type="radio" value="a" :bind={choice} />
            </App>"#
                .to_vec(),
        );
        let archive = ContainerArchive::from_raw_entries("edge".into(), files, 500).unwrap();
        let compiled = compile_legacy_ui(
            archive.read_text("ui/main.ui").unwrap(),
            "ui/main.ui",
            Some(&archive),
        );
        // `__syncData();` must come AFTER `let tasks = [];` to avoid TDZ ReferenceError
        let decl_pos = compiled.js.find("let tasks = [];").unwrap();
        let sync_pos = compiled.js.find("__syncData();").unwrap();
        assert!(sync_pos > decl_pos, "expected __syncData() after logic_code");
        // Commented `// let storage` and local `let audio` must NOT suppress top-level shims
        assert!(compiled.js.contains("const storage = globalThis.softn.storage;"));
        assert!(compiled.js.contains("const audio = globalThis.softn.audio;"));
        // Component exposes `props` alias and `<slot>` fallback
        assert!(compiled.js.contains("const props = __props || {};"));
        assert!(compiled.js.contains("\"Default slot\""));
        // Radio bind compares against value
        assert!(compiled.js.contains("\"checked\": ((choice) === \"a\")"));
        // Trailing comment after apostrophe in text node was stripped
        assert!(!compiled.js.contains("trailing comment after apostrophe"));
    }

    #[test]
    fn reports_parse_diagnostics_with_line_and_column_and_preserves_partial_render() {
        let unclosed = compile_legacy_ui("<App><Text>{a</Text></App>", "ui/main.ui", None);
        assert!(
            unclosed
                .diagnostics
                .iter()
                .any(|d| d.contains("ui/main.ui, line 1, column 7: Unclosed tag: <Text>")),
            "unexpected diagnostics: {:?}",
            unclosed.diagnostics
        );

        let partial = compile_legacy_ui(
            "<App>\n  <Text>Still drawn</Text>\n  <Text>{1 +}</Text>\n</App>",
            "ui/main.ui",
            None,
        );
        assert!(
            partial
                .diagnostics
                .iter()
                .any(|d| d.contains("ui/main.ui, line 3, column")),
            "unexpected diagnostics: {:?}",
            partial.diagnostics
        );
        assert!(
            partial.js.contains("\"Still drawn\""),
            "partial valid siblings must still render"
        );
    }

    #[test]
    fn strips_commented_blocks_handles_regex_and_trailing_decimal_and_destructuring() {
        let src = r#"<!-- <logic>throw new Error("commented out");</logic> -->
<!-- <data><collection name="ghost" as="ghost" /></data> -->
<logic>
let {
  storage,
  audio
} = globalThis.custom || {};
let pattern = "a}b";
</logic>
<App>
  <Text>{1.}</Text>
  <Text>{/a\}b/.test(pattern) ? "ok" : "no"}</Text>
  <button @click={async () => { pattern = "done"; }}>Run</button>
</App>"#;
        let compiled = compile_legacy_ui(src, "ui/main.ui", None);
        assert!(
            compiled.diagnostics.is_empty(),
            "unexpected diagnostics: {:?}",
            compiled.diagnostics
        );
        assert!(!compiled.js.contains("commented out"));
        assert!(!compiled.js.contains("\"ghost\""));
        assert!(!compiled.js.contains("__bindSetters"));
        assert!(!compiled.js.contains("const storage = globalThis.softn.storage;"));
        assert!(!compiled.js.contains("const audio = globalThis.softn.audio;"));
        assert!(compiled.js.contains(".then(__safeRenderUi, __safeRenderUi)"));
        assert!(compiled.js.contains("/a\\}b/.test(pattern)"));
    }

    #[test]
    fn preserves_html_comment_markers_inside_logic_and_handles_complex_destructuring() {
        let src = r#"<!-- <logic>let ignored = 1;</logic> -->
<logic>
let marker = "<!-- not an html comment";
let {
  storage = "x,y}", // comment with } and audio
  svc: { audio = `a}b` } = {},
} = globalThis.custom || {};
</logic>
<App>
  <Text>{marker}</Text>
</App>"#;
        let compiled = compile_legacy_ui(src, "ui/main.ui", None);
        assert!(
            compiled.diagnostics.is_empty(),
            "unexpected diagnostics: {:?}",
            compiled.diagnostics
        );
        assert!(!compiled.js.contains("let ignored = 1"));
        assert!(compiled.js.contains("<!-- not an html comment"));
        assert!(!compiled.js.contains("const storage = globalThis.softn.storage;"));
        assert!(!compiled.js.contains("const audio = globalThis.softn.audio;"));
    }

    #[test]
    fn handles_multibyte_utf8_near_angle_brackets_and_regex_quotes_in_logic() {
        // Regression test: `</a> · <a ...>` puts the 2-byte UTF-8 `·` at byte offset 5..7
        // after `<`, which previously panicked inside `match_raw_block_open` on `&rest[1..6]`.
        let src = r#"<logic>
let rx = /don't break "on" quotes/;
let label = "ready";
</logic>
<App>
  <p><a href="https://example.com">FormLogic</a> · <a href="https://softn.com">SoftN</a> — ⚡</p>
  <Text>{label}</Text>
</App>"#;
        let compiled = compile_legacy_ui(src, "ui/title.ui", None);
        assert!(
            compiled.diagnostics.is_empty(),
            "unexpected diagnostics: {:?}",
            compiled.diagnostics
        );
        assert!(compiled.js.contains("/don't break \"on\" quotes/"));
        assert!(compiled.js.contains("·"));

        // Stray closing tag records a diagnostic instead of truncating the rest of the template.
        let stray = compile_legacy_ui("<App><p>Before</p></stray><p>After</p></App>", "ui/stray.ui", None);
        assert!(
            stray.diagnostics.iter().any(|d| d.contains("Unexpected closing tag: </stray>")),
            "expected unexpected closing tag diagnostic, got: {:?}",
            stray.diagnostics
        );
        assert!(stray.js.contains("After"), "template after stray closing tag must still compile");
    }

    #[test]
    fn bounds_deeply_nested_destructuring_without_stack_overflow() {
        let depth = 200;
        let open = "[".repeat(depth);
        let close = "]".repeat(depth);
        let src = format!(
            "<logic>\nlet {open}x{close} = [];\nlet ok = 1;\n</logic>\n<App><Text>{{ok}}</Text></App>"
        );
        let compiled = compile_legacy_ui(&src, "ui/deep.ui", None);
        assert!(compiled.js.contains("let ok = 1;"));
    }
}
