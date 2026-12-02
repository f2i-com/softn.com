//! Apache `.htaccess` Parser & Rewrite/Access Evaluator (Zero-regex-crate, ReDoS-immune).
//!
//! Used identically in `softn-wasm` (browser Backend Worker) and `softn-server` (native Rust host).
//! Implements bounded-step pattern matching, `RewriteEngine`, `RewriteBase`, `RewriteCond`,
//! `RewriteRule` (`L`, `END`, `QSA`, `NC`, `R`, `R=code`, `F`, `G`), `Require all denied`,
//! `Deny from all`, `<Files>` / `<FilesMatch>`, `<Limit>` / `<LimitExcept>`, `RedirectMatch`,
//! and `DirectoryIndex`. Fails closed on oversized (>64 KiB) or malformed sections.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const MAX_HTACCESS_BYTES: usize = 64 * 1024;
const MAX_RULES: usize = 256;
const MAX_DENIES: usize = 64;
const MAX_CONDS_PER_RULE: usize = 64;
const MAX_PATTERN_BYTES: usize = 512;
const MAX_MATCH_STEPS: usize = 20_000;
const MAX_MATCH_INPUT_CHARS: usize = 4096;
const MAX_EXPAND_BYTES: usize = 16 * 1024;

#[derive(Debug, Clone, PartialEq, Eq)]
enum PatternMatch {
    Matched(Vec<String>),
    NoMatch,
    ErrorOrBudget,
}

fn is_top_level_start_anchored(node: &PatNode) -> bool {
    match node {
        PatNode::StartAnchor => true,
        PatNode::Seq(items) => items.first().is_some_and(is_top_level_start_anchored),
        PatNode::Group { inner, .. } => is_top_level_start_anchored(inner),
        PatNode::Alt(branches) => !branches.is_empty() && branches.iter().all(is_top_level_start_anchored),
        _ => false,
    }
}

fn eval_pattern_strict(pattern: &str, text: &str, nocase: bool) -> PatternMatch {
    if pattern.len() > MAX_PATTERN_BYTES {
        return PatternMatch::ErrorOrBudget;
    }
    let pat_chars: Vec<char> = pattern.chars().collect();
    let txt_chars: Vec<char> = text.chars().collect();
    if txt_chars.len() > MAX_MATCH_INPUT_CHARS {
        return PatternMatch::ErrorOrBudget;
    }
    let mut pos = 0usize;
    let Some(ast) = parse_alt(&pat_chars, &mut pos) else {
        return PatternMatch::ErrorOrBudget;
    };
    if pos != pat_chars.len() {
        return PatternMatch::ErrorOrBudget;
    }
    let mut steps = 0usize;
    let start_limit = if is_top_level_start_anchored(&ast) {
        1
    } else {
        txt_chars.len() + 1
    };

    for start in 0..start_limit {
        let mut caps = vec![String::new(); 10];
        if let Some(end) = eval_node(&ast, &txt_chars, start, nocase, &mut caps, &mut steps) {
            caps[0] = txt_chars[start..end].iter().collect();
            return PatternMatch::Matched(caps);
        }
        if steps >= MAX_MATCH_STEPS {
            return PatternMatch::ErrorOrBudget;
        }
    }
    PatternMatch::NoMatch
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DenyMethods {
    pub except: bool,
    pub methods: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FilesDeny {
    pub pattern: String,
    pub is_regex: bool,
    pub methods: Option<DenyMethods>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RewriteCond {
    pub test_string: String,
    pub pattern: String,
    pub negated: bool,
    pub nocase: bool,
    pub or_next: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RewriteRule {
    pub pattern: String,
    pub negated: bool,
    pub substitution: String,
    pub conds: Vec<RewriteCond>,
    pub last: bool,
    pub end: bool,
    pub qsa: bool,
    pub nocase: bool,
    pub redirect_status: Option<u16>,
    pub forbidden: bool,
    pub gone: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RedirectMatch {
    pub status: u16,
    pub pattern: String,
    pub target: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ParsedHtaccess {
    pub dir_prefix: String,
    pub fail_closed: bool,
    pub rewrite_engine: bool,
    pub rewrite_base: Option<String>,
    pub directory_index: Vec<String>,
    pub dir_denies: Vec<Option<DenyMethods>>,
    pub files_denies: Vec<FilesDeny>,
    pub redirect_matches: Vec<RedirectMatch>,
    pub rewrite_rules: Vec<RewriteRule>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HtaccessRequest {
    pub path: String,
    pub query: String,
    pub method: String,
    #[serde(default)]
    pub host: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "action", rename_all = "lowercase")]
pub enum HtaccessOutcome {
    Allow {
        path: String,
        query: String,
    },
    Deny {
        status: u16,
    },
    Redirect {
        status: u16,
        location: String,
    },
}

/// Bounded-step regex-subset matcher with capture groups (`^`, `$`, `.`, `*`, `+`, `?`,
/// `[abc]`, `[^a]`, `\d`, `\w`, `\s`, `(...)`, `|`). Immune to catastrophic backtracking.
pub fn match_pattern(pattern: &str, text: &str, nocase: bool) -> Option<Vec<String>> {
    match eval_pattern_strict(pattern, text, nocase) {
        PatternMatch::Matched(caps) => Some(caps),
        PatternMatch::NoMatch | PatternMatch::ErrorOrBudget => None,
    }
}

#[derive(Debug, Clone)]
enum PatNode {
    Alt(Vec<PatNode>),
    Seq(Vec<PatNode>),
    StartAnchor,
    EndAnchor,
    Any,
    Literal(char),
    Class { negated: bool, items: Vec<ClassItem> },
    Group { index: usize, inner: Box<PatNode> },
    Repeat { inner: Box<PatNode>, min: usize, max: Option<usize> },
}

#[derive(Debug, Clone)]
enum ClassItem {
    Single(char),
    Range(char, char),
    Digit,
    Word,
    Space,
}

fn parse_alt(chars: &[char], pos: &mut usize) -> Option<PatNode> {
    let mut group_idx = 0usize;
    parse_alt_inner(chars, pos, &mut group_idx)
}

fn parse_alt_inner(chars: &[char], pos: &mut usize, group_idx: &mut usize) -> Option<PatNode> {
    let mut branches = vec![parse_seq(chars, pos, group_idx)?];
    while chars.get(*pos) == Some(&'|') {
        *pos += 1;
        branches.push(parse_seq(chars, pos, group_idx)?);
    }
    if branches.len() == 1 {
        Some(branches.pop().unwrap())
    } else {
        Some(PatNode::Alt(branches))
    }
}

fn parse_seq(chars: &[char], pos: &mut usize, group_idx: &mut usize) -> Option<PatNode> {
    let mut seq = Vec::new();
    while *pos < chars.len() {
        let c = chars[*pos];
        if c == '|' || c == ')' {
            break;
        }
        let atom = match c {
            '^' => {
                *pos += 1;
                PatNode::StartAnchor
            }
            '$' => {
                *pos += 1;
                PatNode::EndAnchor
            }
            '.' => {
                *pos += 1;
                PatNode::Any
            }
            '(' => {
                *pos += 1;
                let non_cap = chars.get(*pos) == Some(&'?') && chars.get(*pos + 1) == Some(&':');
                let idx = if non_cap {
                    *pos += 2;
                    0
                } else {
                    *group_idx += 1;
                    *group_idx
                };
                let inner = parse_alt_inner(chars, pos, group_idx)?;
                if chars.get(*pos) != Some(&')') {
                    return None;
                }
                *pos += 1;
                if idx == 0 {
                    inner
                } else {
                    PatNode::Group {
                        index: idx,
                        inner: Box::new(inner),
                    }
                }
            }
            '[' => parse_class(chars, pos)?,
            '\\' => {
                *pos += 1;
                let esc = *chars.get(*pos)?;
                *pos += 1;
                match esc {
                    'd' => PatNode::Class {
                        negated: false,
                        items: vec![ClassItem::Digit],
                    },
                    'D' => PatNode::Class {
                        negated: true,
                        items: vec![ClassItem::Digit],
                    },
                    'w' => PatNode::Class {
                        negated: false,
                        items: vec![ClassItem::Word],
                    },
                    'W' => PatNode::Class {
                        negated: true,
                        items: vec![ClassItem::Word],
                    },
                    's' => PatNode::Class {
                        negated: false,
                        items: vec![ClassItem::Space],
                    },
                    'S' => PatNode::Class {
                        negated: true,
                        items: vec![ClassItem::Space],
                    },
                    other => PatNode::Literal(other),
                }
            }
            other => {
                *pos += 1;
                PatNode::Literal(other)
            }
        };

        let quantified = match chars.get(*pos) {
            Some(&'*') => {
                *pos += 1;
                if chars.get(*pos) == Some(&'?') {
                    *pos += 1;
                }
                PatNode::Repeat {
                    inner: Box::new(atom),
                    min: 0,
                    max: None,
                }
            }
            Some(&'+') => {
                *pos += 1;
                if chars.get(*pos) == Some(&'?') {
                    *pos += 1;
                }
                PatNode::Repeat {
                    inner: Box::new(atom),
                    min: 1,
                    max: None,
                }
            }
            Some(&'?') => {
                *pos += 1;
                PatNode::Repeat {
                    inner: Box::new(atom),
                    min: 0,
                    max: Some(1),
                }
            }
            _ => atom,
        };
        seq.push(quantified);
    }
    Some(PatNode::Seq(seq))
}

fn parse_class(chars: &[char], pos: &mut usize) -> Option<PatNode> {
    *pos += 1; // skip '['
    let negated = if chars.get(*pos) == Some(&'^') {
        *pos += 1;
        true
    } else {
        false
    };
    let mut items = Vec::new();
    while *pos < chars.len() && chars[*pos] != ']' {
        let ch = if chars[*pos] == '\\' {
            *pos += 1;
            let esc = *chars.get(*pos)?;
            *pos += 1;
            match esc {
                'd' => {
                    items.push(ClassItem::Digit);
                    continue;
                }
                'w' => {
                    items.push(ClassItem::Word);
                    continue;
                }
                's' => {
                    items.push(ClassItem::Space);
                    continue;
                }
                o => o,
            }
        } else {
            let c = chars[*pos];
            *pos += 1;
            c
        };
        if chars.get(*pos) == Some(&'-') && chars.get(*pos + 1).is_some_and(|&n| n != ']') {
            *pos += 1;
            let hi = chars[*pos];
            *pos += 1;
            items.push(ClassItem::Range(ch, hi));
        } else {
            items.push(ClassItem::Single(ch));
        }
    }
    if chars.get(*pos) != Some(&']') {
        return None;
    }
    *pos += 1;
    Some(PatNode::Class { negated, items })
}

fn char_eq(a: char, b: char, nocase: bool) -> bool {
    if nocase {
        a.eq_ignore_ascii_case(&b)
    } else {
        a == b
    }
}

fn eval_node(
    node: &PatNode,
    txt: &[char],
    pos: usize,
    nocase: bool,
    caps: &mut Vec<String>,
    steps: &mut usize,
) -> Option<usize> {
    *steps += 1;
    if *steps > MAX_MATCH_STEPS {
        return None;
    }
    match node {
        PatNode::StartAnchor => (pos == 0).then_some(pos),
        PatNode::EndAnchor => (pos == txt.len()).then_some(pos),
        PatNode::Any => (pos < txt.len() && txt[pos] != '\n').then_some(pos + 1),
        PatNode::Literal(c) => (pos < txt.len() && char_eq(txt[pos], *c, nocase)).then_some(pos + 1),
        PatNode::Class { negated, items } => {
            if pos >= txt.len() {
                return None;
            }
            let c = txt[pos];
            let matched = items.iter().any(|it| match it {
                ClassItem::Single(x) => char_eq(c, *x, nocase),
                ClassItem::Range(lo, hi) => {
                    if nocase {
                        let cl = c.to_ascii_lowercase();
                        cl >= lo.to_ascii_lowercase() && cl <= hi.to_ascii_lowercase()
                    } else {
                        c >= *lo && c <= *hi
                    }
                }
                ClassItem::Digit => c.is_ascii_digit(),
                ClassItem::Word => c.is_ascii_alphanumeric() || c == '_',
                ClassItem::Space => c.is_ascii_whitespace(),
            });
            if matched ^ *negated {
                Some(pos + 1)
            } else {
                None
            }
        }
        PatNode::Group { index, inner } => {
            let end = eval_node(inner, txt, pos, nocase, caps, steps)?;
            if *index < caps.len() {
                caps[*index] = txt[pos..end].iter().collect();
            }
            Some(end)
        }
        PatNode::Alt(branches) => {
            for b in branches {
                let mut saved = caps.clone();
                if let Some(end) = eval_node(b, txt, pos, nocase, &mut saved, steps) {
                    *caps = saved;
                    return Some(end);
                }
            }
            None
        }
        PatNode::Seq(items) => eval_seq(items, 0, txt, pos, nocase, caps, steps),
        PatNode::Repeat { inner, min, max } => {
            eval_repeat(inner, *min, *max, &[], txt, pos, nocase, caps, steps)
        }
    }
}

fn eval_seq(
    items: &[PatNode],
    idx: usize,
    txt: &[char],
    pos: usize,
    nocase: bool,
    caps: &mut Vec<String>,
    steps: &mut usize,
) -> Option<usize> {
    if idx >= items.len() {
        return Some(pos);
    }
    if let PatNode::Repeat { inner, min, max } = &items[idx] {
        return eval_repeat(inner, *min, *max, &items[idx + 1..], txt, pos, nocase, caps, steps);
    }
    let next_pos = eval_node(&items[idx], txt, pos, nocase, caps, steps)?;
    eval_seq(items, idx + 1, txt, next_pos, nocase, caps, steps)
}

#[allow(clippy::too_many_arguments)]
fn eval_repeat(
    inner: &PatNode,
    min: usize,
    max: Option<usize>,
    tail: &[PatNode],
    txt: &[char],
    pos: usize,
    nocase: bool,
    caps: &mut Vec<String>,
    steps: &mut usize,
) -> Option<usize> {
    let mut states: Vec<(usize, Vec<String>)> = vec![(pos, caps.clone())];
    let mut cur = pos;
    let mut cur_caps = caps.clone();
    let limit = max.unwrap_or(txt.len().saturating_sub(pos));
    for _ in 0..limit {
        let mut tmp_caps = cur_caps.clone();
        if let Some(next) = eval_node(inner, txt, cur, nocase, &mut tmp_caps, steps) {
            if next == cur {
                break;
            }
            cur = next;
            cur_caps = tmp_caps;
            states.push((cur, cur_caps.clone()));
        } else {
            break;
        }
    }
    for count in (min..states.len()).rev() {
        let (p, ref st_caps) = states[count];
        let mut try_caps = st_caps.clone();
        if let Some(end) = eval_seq(tail, 0, txt, p, nocase, &mut try_caps, steps) {
            *caps = try_caps;
            return Some(end);
        }
    }
    None
}

fn glob_to_regex(glob: &str) -> String {
    let mut out = String::from("^");
    for c in glob.chars() {
        match c {
            '*' => out.push_str(".*"),
            '?' => out.push('.'),
            '.' | '+' | '(' | ')' | '[' | ']' | '{' | '}' | '^' | '$' | '|' | '\\' => {
                out.push('\\');
                out.push(c);
            }
            _ => out.push(c),
        }
    }
    out.push('$');
    out
}

fn split_tokens(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut cur = String::new();
    let mut quote: Option<char> = None;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if let Some(q) = quote {
            if c == '\\' {
                if let Some(next) = chars.next() {
                    cur.push(next);
                }
            } else if c == q {
                quote = None;
            } else {
                cur.push(c);
            }
        } else if c == '"' || c == '\'' {
            quote = Some(c);
        } else if c.is_ascii_whitespace() {
            if !cur.is_empty() {
                out.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(c);
        }
    }
    if !cur.is_empty() {
        out.push(cur);
    }
    out
}

pub fn parse_htaccess(dir_prefix: &str, content: &str) -> ParsedHtaccess {
    let mut parsed = ParsedHtaccess {
        dir_prefix: dir_prefix.trim_matches('/').to_string(),
        ..Default::default()
    };
    if content.len() > MAX_HTACCESS_BYTES {
        parsed.fail_closed = true;
        return parsed;
    }

    let mut pending_conds: Vec<RewriteCond> = Vec::new();
    let mut section_stack: Vec<String> = Vec::new();
    let mut active_files: Option<(String, bool)> = None;
    let mut active_limit: Option<DenyMethods> = None;
    let mut ignore_if_depth: usize = 0;

    for raw_line in content.lines() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }

        // Section tags `<Files ...>`, `<FilesMatch ...>`, `<Limit ...>`, `<IfModule ...>`, `</...>`
        if line.starts_with('<') {
            if !line.ends_with('>') {
                parsed.fail_closed = true;
                return parsed;
            }
            let inner = &line[1..line.len() - 1];
            if let Some(closing) = inner.strip_prefix('/') {
                if closing.ends_with(char::is_whitespace) || closing.contains(char::is_whitespace) {
                    parsed.fail_closed = true;
                    return parsed;
                }
                let cname = closing.to_ascii_lowercase();
                if matches!(cname.as_str(), "if" | "elseif" | "else") {
                    if ignore_if_depth == 0 {
                        parsed.fail_closed = true;
                        return parsed;
                    }
                    ignore_if_depth -= 1;
                    continue;
                }
                if ignore_if_depth > 0 {
                    continue;
                }
                let Some(top) = section_stack.pop() else {
                    parsed.fail_closed = true;
                    return parsed;
                };
                if top != cname {
                    parsed.fail_closed = true;
                    return parsed;
                }
                if top == "files" || top == "filesmatch" {
                    active_files = None;
                } else if top == "limit" || top == "limitexcept" {
                    active_limit = None;
                }
                continue;
            }

            let toks = split_tokens(inner);
            if toks.is_empty() {
                parsed.fail_closed = true;
                return parsed;
            }
            let tag = toks[0].to_ascii_lowercase();
            if matches!(tag.as_str(), "if" | "elseif" | "else") {
                // Apache <If> blocks can contain access controls we don't evaluate — fail closed.
                parsed.fail_closed = true;
                return parsed;
            }
            if ignore_if_depth > 0 {
                continue;
            }
            match tag.as_str() {
                "files" => {
                    let (pat, is_regex) = if toks.get(1).map(String::as_str) == Some("~") {
                        (toks.get(2).cloned().unwrap_or_default(), true)
                    } else {
                        (toks.get(1).cloned().unwrap_or_default(), false)
                    };
                    if pat.len() > MAX_PATTERN_BYTES {
                        parsed.fail_closed = true;
                        return parsed;
                    }
                    active_files = Some((pat, is_regex));
                    section_stack.push(tag);
                }
                "filesmatch" => {
                    let pat = toks.get(1).cloned().unwrap_or_default();
                    if pat.len() > MAX_PATTERN_BYTES {
                        parsed.fail_closed = true;
                        return parsed;
                    }
                    active_files = Some((pat, true));
                    section_stack.push(tag);
                }
                "limit" | "limitexcept" => {
                    let methods: Vec<String> = toks[1..]
                        .iter()
                        .map(|m| {
                            let up = m.to_ascii_uppercase();
                            if up == "HEAD" { "GET".to_string() } else { up }
                        })
                        .collect();
                    active_limit = Some(DenyMethods {
                        except: tag == "limitexcept",
                        methods,
                    });
                    section_stack.push(tag);
                }
                _ => {
                    section_stack.push(tag);
                }
            }
            continue;
        }

        if ignore_if_depth > 0 {
            continue;
        }

        let toks = split_tokens(line);
        if toks.is_empty() {
            continue;
        }
        let directive = toks[0].to_ascii_lowercase();
        let joined_lower = toks
            .iter()
            .map(|t| t.to_ascii_lowercase())
            .collect::<Vec<_>>()
            .join(" ");

        if joined_lower == "require all denied" || joined_lower == "deny from all" {
            if parsed.dir_denies.len() + parsed.files_denies.len() >= MAX_DENIES {
                parsed.fail_closed = true;
                return parsed;
            }
            if let Some((ref pat, is_regex)) = active_files {
                parsed.files_denies.push(FilesDeny {
                    pattern: pat.clone(),
                    is_regex,
                    methods: active_limit.clone(),
                });
            } else {
                parsed.dir_denies.push(active_limit.clone());
            }
            continue;
        }

        // Only access directives apply inside <Files>/<Limit>
        if active_files.is_some() || active_limit.is_some() {
            continue;
        }

        match directive.as_str() {
            "rewriteengine" => {
                parsed.rewrite_engine = toks
                    .get(1)
                    .is_some_and(|v| v.eq_ignore_ascii_case("on"));
            }
            "rewritebase" => {
                if let Some(base) = toks.get(1) {
                    parsed.rewrite_base = Some(base.clone());
                }
            }
            "directoryindex" => {
                parsed.directory_index = toks[1..].to_vec();
            }
            "rewritecond" if toks.len() >= 3 => {
                if pending_conds.len() >= MAX_CONDS_PER_RULE {
                    parsed.fail_closed = true;
                    return parsed;
                }
                let test_string = toks[1].clone();
                let (negated, pat) = match toks[2].strip_prefix('!') {
                    Some(rest) => (true, rest.to_string()),
                    None => (false, toks[2].clone()),
                };
                let flags = parse_flags(toks.get(3).map(String::as_str));
                pending_conds.push(RewriteCond {
                    test_string,
                    pattern: pat,
                    negated,
                    nocase: flags.iter().any(|f| f.eq_ignore_ascii_case("nc")),
                    or_next: flags.iter().any(|f| f.eq_ignore_ascii_case("or")),
                });
            }
            "rewriterule" if toks.len() >= 3 => {
                if parsed.rewrite_rules.len() >= MAX_RULES {
                    parsed.fail_closed = true;
                    return parsed;
                }
                let (negated, pat) = match toks[1].strip_prefix('!') {
                    Some(rest) => (true, rest.to_string()),
                    None => (false, toks[1].clone()),
                };
                let flags = parse_flags(toks.get(3).map(String::as_str));
                let mut redirect_status = None;
                for f in &flags {
                    let fl = f.to_ascii_lowercase();
                    if fl == "r" {
                        redirect_status = Some(302);
                    } else if let Some(code_s) = fl.strip_prefix("r=") {
                        redirect_status = code_s.parse::<u16>().ok().or(Some(302));
                    }
                }
                parsed.rewrite_rules.push(RewriteRule {
                    pattern: pat,
                    negated,
                    substitution: toks[2].clone(),
                    conds: std::mem::take(&mut pending_conds),
                    last: flags.iter().any(|f| f.eq_ignore_ascii_case("l")),
                    end: flags.iter().any(|f| f.eq_ignore_ascii_case("end")),
                    qsa: flags.iter().any(|f| f.eq_ignore_ascii_case("qsa")),
                    nocase: flags.iter().any(|f| f.eq_ignore_ascii_case("nc")),
                    redirect_status,
                    forbidden: flags.iter().any(|f| f.eq_ignore_ascii_case("f")),
                    gone: flags.iter().any(|f| f.eq_ignore_ascii_case("g")),
                });
            }
            "redirectmatch" if toks.len() >= 3 => {
                if parsed.redirect_matches.len() >= MAX_RULES {
                    parsed.fail_closed = true;
                    return parsed;
                }
                let (status, pat, target) = if let Ok(code) = toks[1].parse::<u16>() {
                    (code, toks[2].clone(), toks.get(3).cloned())
                } else {
                    (302, toks[1].clone(), Some(toks[2].clone()))
                };
                parsed.redirect_matches.push(RedirectMatch {
                    status,
                    pattern: pat,
                    target,
                });
            }
            _ => {}
        }
    }

    if !section_stack.is_empty() || ignore_if_depth > 0 {
        parsed.fail_closed = true;
    }
    parsed
}

fn parse_flags(raw: Option<&str>) -> Vec<String> {
    let Some(s) = raw else {
        return Vec::new();
    };
    let inner = s.trim().strip_prefix('[').and_then(|x| x.strip_suffix(']')).unwrap_or(s);
    inner
        .split(',')
        .map(|f| f.trim().to_string())
        .filter(|f| !f.is_empty())
        .collect()
}

fn method_denied(rule: &Option<DenyMethods>, req_method: &str) -> bool {
    let Some(dm) = rule else {
        return true;
    };
    let upper = req_method.to_ascii_uppercase();
    let norm = if upper == "HEAD" { "GET" } else { upper.as_str() };
    let listed = dm.methods.iter().any(|m| m.eq_ignore_ascii_case(norm));
    if dm.except { !listed } else { listed }
}

/// Single-pass variable expansion (never re-scans substituted text, eliminating infinite-loop DoS
/// and secondary variable injection from user-controlled query/header strings).
fn expand_vars(template: &str, req: &HtaccessRequest, path: &str, query: &str) -> String {
    let mut out = String::with_capacity(template.len().min(MAX_EXPAND_BYTES));
    let bytes = template.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() && out.len() < MAX_EXPAND_BYTES {
        if bytes[i] == b'%' && bytes.get(i + 1) == Some(&b'{') {
            if let Some(rel_end) = template[i + 2..].find('}') {
                let var = &template[i + 2..i + 2 + rel_end];
                let val: &str = match var {
                    "REQUEST_URI" => path,
                    "REQUEST_FILENAME" => path.trim_start_matches('/'),
                    "QUERY_STRING" => query,
                    "REQUEST_METHOD" => &req.method,
                    "HTTP_HOST" => &req.host,
                    "HTTPS" => "on",
                    _ if var.starts_with("HTTP:") => {
                        let hdr = var[5..].to_ascii_lowercase();
                        if matches!(hdr.as_str(), "cookie" | "authorization" | "proxy-authorization") {
                            ""
                        } else {
                            req.headers
                                .iter()
                                .find(|(k, _)| k.eq_ignore_ascii_case(&hdr))
                                .map(|(_, v)| v.as_str())
                                .unwrap_or("")
                        }
                    }
                    _ => "",
                };
                let remaining = MAX_EXPAND_BYTES.saturating_sub(out.len());
                if val.len() <= remaining {
                    out.push_str(val);
                } else {
                    for ch in val.chars() {
                        if out.len() + ch.len_utf8() > MAX_EXPAND_BYTES {
                            break;
                        }
                        out.push(ch);
                    }
                }
                i += 2 + rel_end + 1;
                continue;
            }
        }
        let ch = template[i..].chars().next().unwrap();
        if out.len() + ch.len_utf8() > MAX_EXPAND_BYTES {
            break;
        }
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn sanitize_redirect_location(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty()
        || trimmed.bytes().any(|b| b < 0x20 || b == 0x7f || b == b'\\')
        || trimmed.starts_with("//")
        || trimmed.starts_with("/\\")
    {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if lower.starts_with("javascript:") || lower.starts_with("data:") || lower.starts_with("vbscript:") {
        return None;
    }
    Some(trimmed.to_string())
}

fn percent_decode_htaccess_segment(seg: &str) -> Option<String> {
    let bytes = seg.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            if i + 2 >= bytes.len() {
                return None;
            }
            let hi = (bytes[i + 1] as char).to_digit(16)?;
            let lo = (bytes[i + 2] as char).to_digit(16)?;
            let b = ((hi << 4) | lo) as u8;
            if b < 0x20 || b == 0x7f || b == b'/' || b == b'\\' {
                return None;
            }
            out.push(b);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn normalize_htaccess_path(raw: &str) -> Option<String> {
    if raw.bytes().any(|b| b < 0x20 || b == 0x7f || b == b'\\') {
        return None;
    }
    let mut stack: Vec<String> = Vec::new();
    for seg in raw.split('/') {
        if seg.is_empty() || seg == "." {
            continue;
        }
        let decoded = percent_decode_htaccess_segment(seg)?;
        if decoded == "." {
            continue;
        }
        if decoded == ".." {
            stack.pop()?;
            continue;
        }
        stack.push(decoded);
    }
    if stack.is_empty() {
        Some("/".to_string())
    } else {
        Some(format!("/{}", stack.join("/")))
    }
}

fn check_files_denies<F>(ht: &ParsedHtaccess, path: &str, method: &str, is_file: &F) -> bool
where
    F: Fn(&str) -> bool,
{
    let trimmed = path.trim_end_matches('/');
    let mut names_to_check: Vec<&str> = Vec::new();
    let final_name = trimmed.rsplit('/').next().unwrap_or("");
    if !final_name.is_empty() {
        names_to_check.push(final_name);
    }
    // Also check intermediate PATH_INFO file segments (e.g. `/config.php/extra` when `/config.php` exists).
    let stripped = trimmed.trim_start_matches('/');
    if stripped.contains('/') {
        let mut prefix = String::new();
        let parts: Vec<&str> = stripped.split('/').collect();
        for (idx, seg) in parts.iter().enumerate() {
            if idx + 1 >= parts.len() {
                break;
            }
            if seg.is_empty() {
                continue;
            }
            prefix.push('/');
            prefix.push_str(seg);
            if is_file(&prefix) || is_file(prefix.trim_start_matches('/')) {
                names_to_check.push(seg);
            }
        }
    }
    for filename in names_to_check {
        for fd in &ht.files_denies {
            let pat = if fd.is_regex {
                fd.pattern.clone()
            } else {
                glob_to_regex(&fd.pattern)
            };
            match eval_pattern_strict(&pat, filename, false) {
                PatternMatch::Matched(_) if method_denied(&fd.methods, method) => return true,
                PatternMatch::ErrorOrBudget => return true,
                _ => {}
            }
        }
    }
    false
}

fn expand_backrefs(sub: &str, rule_caps: &[String], cond_caps: &[String]) -> String {
    let mut out = String::with_capacity(sub.len().min(MAX_EXPAND_BYTES));
    let bytes = sub.as_bytes();
    let mut i = 0;
    while i < bytes.len() && out.len() < MAX_EXPAND_BYTES {
        if (bytes[i] == b'$' || bytes[i] == b'%') && i + 1 < bytes.len() && bytes[i + 1].is_ascii_digit() {
            let idx = (bytes[i + 1] - b'0') as usize;
            let src = if bytes[i] == b'$' { rule_caps } else { cond_caps };
            if let Some(val) = src.get(idx) {
                let rem = MAX_EXPAND_BYTES.saturating_sub(out.len());
                if val.len() <= rem {
                    out.push_str(val);
                } else {
                    let mut end = rem;
                    while end > 0 && !val.is_char_boundary(end) {
                        end -= 1;
                    }
                    out.push_str(&val[..end]);
                }
            }
            i += 2;
        } else {
            let ch = sub[i..].chars().next().unwrap();
            if out.len() + ch.len_utf8() > MAX_EXPAND_BYTES {
                break;
            }
            out.push(ch);
            i += ch.len_utf8();
        }
    }
    out
}

/// Evaluate a parsed `.htaccess` file against `req` with VFS probes `is_file` and `is_dir`.
fn check_redirect_matches(ht: &ParsedHtaccess, path: &str) -> Option<HtaccessOutcome> {
    for rm in &ht.redirect_matches {
        match eval_pattern_strict(&rm.pattern, path, false) {
            PatternMatch::Matched(caps) => {
                if rm.status >= 400 {
                    return Some(HtaccessOutcome::Deny { status: rm.status });
                }
                if let Some(ref target) = rm.target {
                    let expanded = expand_backrefs(target, &caps, &[]);
                    if let Some(safe_loc) = sanitize_redirect_location(&expanded) {
                        return Some(HtaccessOutcome::Redirect {
                            status: rm.status,
                            location: safe_loc,
                        });
                    }
                    return Some(HtaccessOutcome::Deny { status: 403 });
                }
            }
            PatternMatch::ErrorOrBudget => return Some(HtaccessOutcome::Deny { status: 403 }),
            PatternMatch::NoMatch => {}
        }
    }
    None
}

pub fn evaluate_htaccess<F, D>(
    ht: &ParsedHtaccess,
    req: &HtaccessRequest,
    is_file: F,
    is_dir: D,
) -> HtaccessOutcome
where
    F: Fn(&str) -> bool,
    D: Fn(&str) -> bool,
{
    if ht.fail_closed {
        return HtaccessOutcome::Deny { status: 403 };
    }
    let Some(norm_path) = normalize_htaccess_path(&req.path) else {
        return HtaccessOutcome::Deny { status: 403 };
    };
    let scope_prefix = ht.dir_prefix.trim_matches('/');
    if !scope_prefix.is_empty() {
        let rel_check = norm_path.trim_start_matches('/');
        if rel_check != scope_prefix && !rel_check.starts_with(&format!("{scope_prefix}/")) {
            return HtaccessOutcome::Allow {
                path: norm_path,
                query: req.query.clone(),
            };
        }
    }
    for dm in &ht.dir_denies {
        if method_denied(dm, &req.method) {
            return HtaccessOutcome::Deny { status: 403 };
        }
    }
    if check_files_denies(ht, &norm_path, &req.method, &is_file) {
        return HtaccessOutcome::Deny { status: 403 };
    }
    if let Some(outcome) = check_redirect_matches(ht, &norm_path) {
        return outcome;
    }

    let orig_path = norm_path.clone();
    let mut cur_path = norm_path;
    let mut cur_query = req.query.clone();

    if !ht.rewrite_engine {
        return HtaccessOutcome::Allow {
            path: cur_path,
            query: cur_query,
        };
    }

    for rule in &ht.rewrite_rules {
        let rel_full = cur_path.trim_start_matches('/');
        let rel = if !scope_prefix.is_empty() {
            rel_full
                .strip_prefix(&format!("{scope_prefix}/"))
                .or_else(|| if rel_full == scope_prefix { Some("") } else { None })
                .unwrap_or(rel_full)
        } else {
            rel_full
        };
        let rule_caps = match eval_pattern_strict(&rule.pattern, rel, rule.nocase) {
            PatternMatch::Matched(c) if !rule.negated => c,
            PatternMatch::NoMatch if rule.negated => vec![String::new(); 10],
            PatternMatch::ErrorOrBudget => return HtaccessOutcome::Deny { status: 403 },
            _ => continue,
        };

        // Evaluate RewriteCond chain
        let mut cond_caps = vec![String::new(); 10];
        let mut all_ok = true;
        let mut or_matched = false;
        for (idx, cond) in rule.conds.iter().enumerate() {
            let expanded = expand_vars(&cond.test_string, req, &cur_path, &cur_query);
            let matched = match cond.pattern.as_str() {
                "-f" => is_file(&expanded),
                "-d" => is_dir(&expanded),
                p if p.starts_with('=') => {
                    if cond.nocase {
                        expanded.eq_ignore_ascii_case(&p[1..])
                    } else {
                        expanded == p[1..]
                    }
                }
                p => match eval_pattern_strict(p, &expanded, cond.nocase) {
                    PatternMatch::Matched(caps) => {
                        cond_caps = caps;
                        true
                    }
                    PatternMatch::NoMatch => false,
                    PatternMatch::ErrorOrBudget => return HtaccessOutcome::Deny { status: 403 },
                },
            };
            let result = if cond.negated { !matched } else { matched };
            let prev_or = idx > 0 && rule.conds[idx - 1].or_next;
            if prev_or {
                or_matched = or_matched || result;
            } else {
                or_matched = result;
            }
            if !cond.or_next && !or_matched {
                all_ok = false;
                break;
            }
        }
        if !all_ok {
            continue;
        }

        if rule.forbidden {
            return HtaccessOutcome::Deny { status: 403 };
        }
        if rule.gone {
            return HtaccessOutcome::Deny { status: 410 };
        }
        if rule.substitution != "-" {
            let expanded_vars = expand_vars(&rule.substitution, req, &cur_path, &cur_query);
            let target = expand_backrefs(&expanded_vars, &rule_caps, &cond_caps);
            let (new_p, new_q) = match target.split_once('?') {
                Some((p, q)) => (p.to_string(), Some(q.to_string())),
                None => (target, None),
            };
            let next_query = match new_q {
                Some(nq) => {
                    if rule.qsa && !cur_query.is_empty() {
                        if nq.is_empty() {
                            cur_query.clone()
                        } else {
                            format!("{nq}&{cur_query}")
                        }
                    } else {
                        nq
                    }
                }
                None => cur_query.clone(),
            };
            if let Some(status) = rule.redirect_status {
                let raw_loc = if next_query.is_empty() {
                    new_p
                } else {
                    format!("{new_p}?{next_query}")
                };
                if let Some(safe_loc) = sanitize_redirect_location(&raw_loc) {
                    return HtaccessOutcome::Redirect {
                        status,
                        location: safe_loc,
                    };
                }
                return HtaccessOutcome::Deny { status: 403 };
            }
            let candidate = if new_p.starts_with('/') {
                new_p
            } else if let Some(ref base) = ht.rewrite_base {
                format!("{}/{}", base.trim_end_matches('/'), new_p.trim_start_matches('/'))
            } else if !scope_prefix.is_empty() {
                format!("/{scope_prefix}/{}", new_p.trim_start_matches('/'))
            } else {
                format!("/{new_p}")
            };
            let Some(clean_candidate) = normalize_htaccess_path(&candidate) else {
                return HtaccessOutcome::Deny { status: 403 };
            };
            let escaped_scope = !scope_prefix.is_empty()
                && !clean_candidate.starts_with(&format!("/{scope_prefix}/"))
                && clean_candidate != format!("/{scope_prefix}");
            cur_path = clean_candidate;
            cur_query = next_query;
            if escaped_scope {
                break;
            }
        }
        if rule.last || rule.end {
            break;
        }
    }

    // Re-evaluate <FilesMatch> denials and RedirectMatch on the rewritten path so rewrites cannot bypass access rules.
    if check_files_denies(ht, &cur_path, &req.method, &is_file) {
        return HtaccessOutcome::Deny { status: 403 };
    }
    if cur_path != orig_path {
        if let Some(outcome) = check_redirect_matches(ht, &cur_path) {
            return outcome;
        }
    }

    HtaccessOutcome::Allow {
        path: cur_path,
        query: cur_query,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrites_front_controller_and_denies_dotfiles() {
        let ht = parse_htaccess(
            "",
            r#"
            <FilesMatch "^\.(env|htaccess)$">
                Require all denied
            </FilesMatch>
            RewriteEngine On
            RewriteCond %{REQUEST_FILENAME} !-f
            RewriteRule ^api/(.*)$ index.php?route=$1 [QSA,L]
            "#,
        );
        let deny = evaluate_htaccess(
            &ht,
            &HtaccessRequest {
                path: "/.env".into(),
                query: "".into(),
                method: "GET".into(),
                host: "app.softn.local".into(),
                headers: BTreeMap::new(),
            },
            |_| false,
            |_| false,
        );
        assert_eq!(deny, HtaccessOutcome::Deny { status: 403 });

        let rw = evaluate_htaccess(
            &ht,
            &HtaccessRequest {
                path: "/api/orders".into(),
                query: "page=2".into(),
                method: "GET".into(),
                host: "app.softn.local".into(),
                headers: BTreeMap::new(),
            },
            |_| false,
            |_| false,
        );
        assert_eq!(
            rw,
            HtaccessOutcome::Allow {
                path: "/index.php".into(),
                query: "route=orders&page=2".into(),
            }
        );
    }

    #[test]
    fn fails_closed_on_mismatched_tags() {
        let ht = parse_htaccess("", "<Files \"*.db\">\nRequire all denied\n");
        assert!(ht.fail_closed);
    }

    #[test]
    fn preserves_redirect_query_expands_vars_and_stops_on_subdir_escape() {
        let ht = parse_htaccess(
            "",
            "RewriteEngine On\nRewriteRule ^old/(.*)$ /new/$1?ref=1 [R=301,QSA,L]\n",
        );
        let redir = evaluate_htaccess(
            &ht,
            &HtaccessRequest {
                path: "/old/page".into(),
                query: "a=2".into(),
                method: "GET".into(),
                host: "example.test".into(),
                headers: BTreeMap::new(),
            },
            |_| false,
            |_| false,
        );
        assert_eq!(
            redir,
            HtaccessOutcome::Redirect {
                status: 301,
                location: "/new/page?ref=1&a=2".into(),
            }
        );

        let sub = parse_htaccess(
            "sub",
            "RewriteEngine On\nRewriteRule ^foo$ /other/bar\nRewriteRule ^other/bar$ /broken [F]\n",
        );
        let escaped = evaluate_htaccess(
            &sub,
            &HtaccessRequest {
                path: "/sub/foo".into(),
                query: "".into(),
                method: "GET".into(),
                host: "example.test".into(),
                headers: BTreeMap::new(),
            },
            |_| false,
            |_| false,
        );
        assert_eq!(
            escaped,
            HtaccessOutcome::Allow {
                path: "/other/bar".into(),
                query: "".into(),
            }
        );

        // PATH_INFO on a denied file must still match `<Files>`
        let fht = parse_htaccess("", "<Files \"config.php\">\nRequire all denied\n</Files>\n");
        let path_info_res = evaluate_htaccess(
            &fht,
            &HtaccessRequest {
                path: "/config.php/extra".into(),
                query: "".into(),
                method: "GET".into(),
                host: "example.test".into(),
                headers: BTreeMap::new(),
            },
            |p| p == "/config.php" || p == "config.php",
            |_| false,
        );
        assert_eq!(path_info_res, HtaccessOutcome::Deny { status: 403 });
    }
}
