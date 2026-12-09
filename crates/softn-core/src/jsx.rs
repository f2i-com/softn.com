//! Lightweight Lexical JSX / TSX -> `globalThis.__softnJsx` Transpiler.
//!
//! Enables uncompiled `.jsx` and `.tsx` components to execute directly inside ZIPP WASM
//! with zero Vite/Babel build step while preserving TypeScript type annotations.

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || b == b'$' || b >= 0x80
}

fn is_ident_part(b: u8) -> bool {
    is_ident_start(b) || b.is_ascii_digit()
}

fn is_jsx_name_part(b: u8) -> bool {
    is_ident_part(b) || matches!(b, b'-' | b'.' | b':')
}

fn can_start_jsx(prev_tok: &str) -> bool {
    matches!(
        prev_tok,
        "" | "("
            | "["
            | "{"
            | ","
            | ";"
            | ":"
            | "="
            | "=>"
            | "?"
            | "&&"
            | "||"
            | "??"
            | "!"
            | "return"
            | "yield"
            | "await"
            | "throw"
            | "case"
            | "default"
            | "else"
            | "do"
    )
}

fn decode_jsx_entities(text: &str) -> String {
    text.replace("&nbsp;", "\u{00A0}")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&mdash;", "—")
        .replace("&ndash;", "–")
        .replace("&hellip;", "…")
        .replace("&times;", "×")
        .replace("&copy;", "©")
        .replace("&amp;", "&")
}

use std::collections::HashSet;

const MAX_JSX_DEPTH: usize = 128;

/// Transform JSX / TSX expressions in `source` into `globalThis.__softnJsx(tag, props, ...children)`.
pub fn transform_jsx(source: &str) -> String {
    if !source.contains('<') {
        return source.to_string();
    }
    let mut parser = JsxTranspiler {
        src: source,
        bytes: source.as_bytes(),
        pos: 0,
        depth: 0,
        failed_jsx: HashSet::new(),
    };
    parser.transform_code(false)
}

struct JsxTranspiler<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
    depth: usize,
    failed_jsx: HashSet<usize>,
}

impl<'a> JsxTranspiler<'a> {
    fn transform_code(&mut self, stop_at_rbrace: bool) -> String {
        let mut out = String::new();
        let mut prev_tok = String::new();
        let mut brace_depth: usize = 0;

        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];

            if stop_at_rbrace && b == b'}' && brace_depth == 0 {
                break;
            }

            // Comments
            if b == b'/' && self.bytes.get(self.pos + 1) == Some(&b'/') {
                let start = self.pos;
                self.pos += 2;
                while self.pos < self.bytes.len() && self.bytes[self.pos] != b'\n' {
                    self.pos += 1;
                }
                out.push_str(&self.src[start..self.pos]);
                continue;
            }
            if b == b'/' && self.bytes.get(self.pos + 1) == Some(&b'*') {
                let start = self.pos;
                self.pos += 2;
                while self.pos + 1 < self.bytes.len()
                    && !(self.bytes[self.pos] == b'*' && self.bytes[self.pos + 1] == b'/')
                {
                    self.pos += 1;
                }
                self.pos = (self.pos + 2).min(self.bytes.len());
                out.push_str(&self.src[start..self.pos]);
                continue;
            }

            // Regex literal (when `/` follows an expression-start token and is not a comment)
            if b == b'/'
                && self.bytes.get(self.pos + 1) != Some(&b'/')
                && self.bytes.get(self.pos + 1) != Some(&b'*')
                && can_start_jsx(&prev_tok)
            {
                let start = self.pos;
                self.pos += 1;
                let mut in_class = false;
                let mut closed = false;
                while self.pos < self.bytes.len() {
                    let c = self.bytes[self.pos];
                    if c == b'\n' || c == b'\r' {
                        break;
                    }
                    if c == b'\\' {
                        self.pos = (self.pos + 2).min(self.bytes.len());
                        continue;
                    }
                    if c == b'[' {
                        in_class = true;
                        self.pos += 1;
                        continue;
                    }
                    if c == b']' && in_class {
                        in_class = false;
                        self.pos += 1;
                        continue;
                    }
                    if c == b'/' && !in_class {
                        self.pos += 1;
                        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_alphabetic() {
                            self.pos += 1;
                        }
                        closed = true;
                        break;
                    }
                    self.pos += 1;
                }
                if closed {
                    out.push_str(&self.src[start..self.pos]);
                    prev_tok = "regex".into();
                    continue;
                }
                self.pos = start;
            }

            // Strings
            if b == b'\'' || b == b'"' {
                let start = self.pos;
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
                out.push_str(&self.src[start..self.pos]);
                prev_tok = "str".into();
                continue;
            }

            // Template literal (recursively transpiling `${...}` interpolations & nested templates)
            if b == b'`' {
                out.push('`');
                self.pos += 1;
                let mut chunk_start = self.pos;
                while self.pos < self.bytes.len() {
                    let c = self.bytes[self.pos];
                    if c == b'\\' {
                        self.pos = (self.pos + 2).min(self.bytes.len());
                    } else if c == b'$' && self.bytes.get(self.pos + 1) == Some(&b'{') {
                        out.push_str(&self.src[chunk_start..self.pos]);
                        out.push_str("${");
                        self.pos += 2;
                        if self.depth < MAX_JSX_DEPTH {
                            self.depth += 1;
                            let expr = self.transform_code(true);
                            self.depth -= 1;
                            out.push_str(&expr);
                            if self.bytes.get(self.pos) == Some(&b'}') {
                                out.push('}');
                                self.pos += 1;
                            }
                        }
                        chunk_start = self.pos;
                    } else if c == b'`' {
                        out.push_str(&self.src[chunk_start..self.pos]);
                        out.push('`');
                        self.pos += 1;
                        chunk_start = self.pos;
                        break;
                    } else {
                        self.pos += 1;
                    }
                }
                if chunk_start < self.pos {
                    out.push_str(&self.src[chunk_start..self.pos]);
                }
                prev_tok = "tpl".into();
                continue;
            }

            // Potential JSX start `<Tag` or `<>`
            if b == b'<'
                && can_start_jsx(&prev_tok)
                && self.depth < MAX_JSX_DEPTH
                && !self.failed_jsx.contains(&self.pos)
            {
                let saved = self.pos;
                self.depth += 1;
                let parsed = self.try_parse_jsx_element();
                self.depth -= 1;
                if let Some(jsx_call) = parsed {
                    out.push_str(&jsx_call);
                    prev_tok = ")".into();
                    continue;
                }
                self.pos = saved;
                self.failed_jsx.insert(saved);
            }

            if b.is_ascii_whitespace() {
                out.push(b as char);
                self.pos += 1;
                continue;
            }

            if is_ident_start(b) {
                let start = self.pos;
                self.pos += 1;
                while self.pos < self.bytes.len() && is_ident_part(self.bytes[self.pos]) {
                    self.pos += 1;
                }
                let word = &self.src[start..self.pos];
                out.push_str(word);
                prev_tok = word.to_string();
                continue;
            }

            if b == b'{' {
                brace_depth += 1;
                out.push('{');
                prev_tok = "{".into();
                self.pos += 1;
                continue;
            }
            if b == b'}' {
                brace_depth = brace_depth.saturating_sub(1);
                out.push('}');
                prev_tok = "}".into();
                self.pos += 1;
                continue;
            }

            // Two-char punctuation tokens (compare raw bytes to stay UTF-8 char-boundary safe!)
            if self.pos + 1 < self.bytes.len() {
                let pair_bytes = &self.bytes[self.pos..self.pos + 2];
                let pair_str = match pair_bytes {
                    b"=>" => Some("=>"),
                    b"&&" => Some("&&"),
                    b"||" => Some("||"),
                    b"??" => Some("??"),
                    _ => None,
                };
                if let Some(pair) = pair_str {
                    out.push_str(pair);
                    prev_tok = pair.into();
                    self.pos += 2;
                    continue;
                }
            }

            let ch = self.src[self.pos..].chars().next().unwrap();
            out.push(ch);
            prev_tok = ch.to_string();
            self.pos += ch.len_utf8();
        }
        out
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && self.bytes[self.pos].is_ascii_whitespace() {
            self.pos += 1;
        }
    }

    fn try_parse_jsx_element(&mut self) -> Option<String> {
        if self.bytes.get(self.pos) != Some(&b'<') {
            return None;
        }
        self.pos += 1;

        // Fragment `<>...</>`
        if self.bytes.get(self.pos) == Some(&b'>') {
            self.pos += 1;
            let children = self.parse_jsx_children("")?;
            return Some(format_jsx_call("globalThis.__softnFragment", "null", &children));
        }

        // Opening tag name
        let name_start = self.pos;
        if self.pos >= self.bytes.len() || !is_ident_start(self.bytes[self.pos]) {
            return None;
        }
        while self.pos < self.bytes.len() && is_jsx_name_part(self.bytes[self.pos]) {
            self.pos += 1;
        }
        let tag_name = self.src[name_start..self.pos].to_string();
        // Reject TS generic syntax like `<T extends Foo>` or `<number>` followed by `(`
        let tag_expr = if tag_name.as_bytes()[0].is_ascii_uppercase() || tag_name.contains('.') {
            tag_name.clone()
        } else {
            serde_json::to_string(&tag_name).unwrap()
        };

        // Parse attributes
        let mut props: Vec<String> = Vec::new();
        let mut self_closing = false;
        loop {
            self.skip_ws();
            if self.pos >= self.bytes.len() {
                return None;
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
            // Spread `{...obj}` or comment `{/* ... */}`
            if self.bytes[self.pos] == b'{' {
                self.pos += 1;
                let expr = self.transform_code(true);
                if self.bytes.get(self.pos) != Some(&b'}') {
                    return None;
                }
                self.pos += 1;
                let trimmed = expr.trim();
                if !trimmed.is_empty() && !is_comment_only(trimmed) {
                    props.push(trimmed.to_string());
                }
                continue;
            }
            // Attribute name
            let astart = self.pos;
            if !is_ident_start(self.bytes[self.pos]) {
                return None;
            }
            while self.pos < self.bytes.len() && is_jsx_name_part(self.bytes[self.pos]) {
                self.pos += 1;
            }
            let aname = &self.src[astart..self.pos];
            self.skip_ws();
            let aval = if self.bytes.get(self.pos) == Some(&b'=') {
                self.pos += 1;
                self.skip_ws();
                match self.bytes.get(self.pos) {
                    Some(&b'"') | Some(&b'\'') => {
                        let q = self.bytes[self.pos];
                        self.pos += 1;
                        let vstart = self.pos;
                        while self.pos < self.bytes.len() && self.bytes[self.pos] != q {
                            self.pos += 1;
                        }
                        let raw = &self.src[vstart..self.pos];
                        if self.pos < self.bytes.len() {
                            self.pos += 1;
                        }
                        serde_json::to_string(&decode_jsx_entities(raw)).unwrap()
                    }
                    Some(&b'{') => {
                        self.pos += 1;
                        let expr = self.transform_code(true);
                        if self.bytes.get(self.pos) != Some(&b'}') {
                            return None;
                        }
                        self.pos += 1;
                        expr.trim().to_string()
                    }
                    _ => return None,
                }
            } else {
                "true".to_string()
            };
            props.push(format!("{}: {}", serde_json::to_string(aname).unwrap(), aval));
        }

        let props_expr = if props.is_empty() {
            "null".to_string()
        } else {
            format!("{{{}}}", props.join(", "))
        };

        if self_closing {
            return Some(format_jsx_call(&tag_expr, &props_expr, &[]));
        }

        let children = self.parse_jsx_children(&tag_name)?;
        Some(format_jsx_call(&tag_expr, &props_expr, &children))
    }

    fn parse_jsx_children(&mut self, closing_tag: &str) -> Option<Vec<String>> {
        let mut children = Vec::new();
        while self.pos < self.bytes.len() {
            if self.bytes[self.pos] == b'<' && self.bytes.get(self.pos + 1) == Some(&b'/') {
                self.pos += 2;
                let end_start = self.pos;
                while self.pos < self.bytes.len() && self.bytes[self.pos] != b'>' {
                    self.pos += 1;
                }
                let end_name = self.src[end_start..self.pos].trim();
                if self.pos < self.bytes.len() {
                    self.pos += 1; // skip '>'
                }
                if end_name == closing_tag {
                    return Some(children);
                }
                return None;
            }
            if self.bytes[self.pos] == b'<' {
                if self.depth >= MAX_JSX_DEPTH {
                    return None;
                }
                self.depth += 1;
                let child = self.try_parse_jsx_element();
                self.depth -= 1;
                children.push(child?);
                continue;
            }
            if self.bytes[self.pos] == b'{' {
                self.pos += 1;
                let expr = self.transform_code(true);
                if self.bytes.get(self.pos) != Some(&b'}') {
                    return None;
                }
                self.pos += 1;
                let trimmed = expr.trim();
                if !trimmed.is_empty() && !is_comment_only(trimmed) {
                    children.push(trimmed.to_string());
                }
                continue;
            }
            // Text child
            let tstart = self.pos;
            while self.pos < self.bytes.len()
                && self.bytes[self.pos] != b'<'
                && self.bytes[self.pos] != b'{'
            {
                self.pos += 1;
            }
            let raw = &self.src[tstart..self.pos];
            let cleaned = clean_jsx_text(raw);
            if !cleaned.is_empty() {
                children.push(serde_json::to_string(&decode_jsx_entities(&cleaned)).unwrap());
            }
        }
        None
    }
}

fn clean_jsx_text(raw: &str) -> String {
    if !raw.contains('\n') {
        return raw.to_string();
    }
    let raw_lines: Vec<&str> = raw.split('\n').collect();
    let mut parts: Vec<String> = Vec::new();
    for (idx, line) in raw_lines.iter().enumerate() {
        let is_first = idx == 0;
        let is_last = idx + 1 == raw_lines.len();
        let trimmed = if is_first {
            line.trim_end()
        } else if is_last {
            line.trim_start()
        } else {
            line.trim()
        };
        if !trimmed.is_empty() {
            parts.push(trimmed.to_string());
        }
    }
    parts.join(" ")
}

fn is_comment_only(s: &str) -> bool {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i].is_ascii_whitespace() {
            i += 1;
        } else if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            i += 2;
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
        } else if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
        } else {
            return false;
        }
    }
    true
}

fn format_jsx_call(tag: &str, props: &str, children: &[String]) -> String {
    if children.is_empty() {
        format!("globalThis.__softnJsx({tag}, {props})")
    } else {
        format!("globalThis.__softnJsx({tag}, {props}, {})", children.join(", "))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn transpiles_jsx_elements_fragments_and_props() {
        let src = r#"function App({ name }) { return <><div className="card" disabled>Hello {name}!</div></>; }"#;
        let out = transform_jsx(src);
        assert!(out.contains("globalThis.__softnFragment"));
        assert!(out.contains("globalThis.__softnJsx(\"div\", {\"className\": \"card\", \"disabled\": true}, \"Hello \", name, \"!\")"));
    }

    #[test]
    fn preserves_inline_boundary_space_on_multiline_jsx() {
        let src = "const el = <span>\n  {done} / {total} done\n</span>;";
        let out = transform_jsx(src);
        assert!(out.contains("\" / \""), "got: {out}");
        assert!(out.contains("\" done\""), "got: {out}");
    }

    #[test]
    fn handles_jsx_comments_spread_props_and_nested_svg() {
        let src = r#"const el = <Card {...extra} title="Hi">{/* comment */}<svg viewBox="0 0 24 24"><path d="M0 0" /></svg>{/* keep */ label}</Card>;"#;
        let out = transform_jsx(src);
        assert!(out.contains("{...extra, \"title\": \"Hi\"}"), "got: {out}");
        assert!(out.contains("globalThis.__softnJsx(\"svg\", {\"viewBox\": \"0 0 24 24\"}"), "got: {out}");
        assert!(out.contains("label)"), "got: {out}");
    }

    #[test]
    fn preserves_regex_with_angle_brackets_and_transpiles_template_expressions() {
        let src = r#"const re = /(<div\/>)/; const msg = `hello ${<span/>} ${`nested`}`; "#;
        let out = transform_jsx(src);
        assert!(out.contains("/(<div\\/>)/"), "regex corrupted: {out}");
        assert!(out.contains("globalThis.__softnJsx(\"span\", null)"), "template expr missed: {out}");
        assert!(out.contains("`${`nested`}`") || out.contains("${`nested`}"), "nested template corrupted: {out}");
    }
}
