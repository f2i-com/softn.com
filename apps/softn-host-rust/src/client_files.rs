//! Which files of an app whose backend stays on the server go to its visitors.
//!
//! One rule for the three hosts that keep a backend: the directory
//! (apps/softn-api/lib/client_files.php), the private PHP host and this one. It is written
//! out, with the cases the tests of all three read, in
//! apps/softn-api/test/withheld-files.json: change it there first.
//!
//! This host publishes nothing, so it has nobody to ask about a file that nothing places
//! (`Place::Unplaced`): it refuses it to a visitor, as it does the backend's own, and the log
//! says once which files those are and what the manifest needs (`unplaced_notice`).

use serde_json::Value;
use std::collections::{BTreeMap, HashMap, HashSet};
use std::rc::Rc;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Place {
    /// Goes to visitors.
    Front,
    /// Stays on the server.
    Back,
    /// Nothing says which.
    Unplaced,
}

/// Folders a bundle keeps its pages and their files in. A backend's entry in one of them does
/// not make it the backend's.
const FRONT_FOLDERS: &[&str] = &["assets", "css", "dist", "fonts", "frontend", "images", "js", "public", "static"];

/// Pictures, fonts, style sheets, sounds, videos and models, by their endings.
const PAGE_ASSETS: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "ico", "bmp", "tif", "tiff", "hdr", "exr", "woff", "woff2", "ttf",
    "otf", "eot", "css", "mp3", "wav", "ogg", "opus", "aac", "flac", "m4a", "mp4", "webm", "glb", "gltf", "obj", "fbx",
    "stl",
];

const SCRIPTS: &[&str] = &["js", "ts", "mjs", "cjs", "mts", "cts", "jsx", "tsx"];
/// Pages a server fills in, whose address cannot be told from here: what they name is looked
/// for beside them and from the top.
const SERVER_PAGES: &[&str] = &["php", "phtml", "tpl", "twig", "ejs", "hbs", "jinja", "jinja2", "j2"];
/// What the runtime tries after an import that names no file.
const IMPORT_ENDINGS: &[&str] = &[
    "", ".js", ".mjs", ".ts", ".tsx", ".jsx", "/index.js", "/index.ts", "/index.tsx", "/index.jsx", ".vue", "/index.vue",
];

/// How much page and script text is read for the names in it, and how many names are looked up.
const MAX_TEXT: usize = 8 * 1024 * 1024;
const MAX_NAMES: usize = 100_000;

/// Where each file of a bundle belongs. Files are known by their path in lower case, as the
/// hosts compare them (`path_of`).
pub struct ClientFiles {
    places: BTreeMap<String, Place>,
    /// Each file's path as the bundle has it.
    names: HashMap<String, String>,
    main: String,
    withheld: HashSet<String>,
    /// The files that stay only because the backend starts at the top of the bundle and the
    /// pages are in a folder of their own.
    kept_at_top: Vec<String>,
    /// The app has more text than is read, so a file no page was found to load may be a page's.
    stopped: bool,
}

impl ClientFiles {
    /// Place every file of a bundle but its manifest. `manifest` is that as it was written.
    pub fn new(files: &HashMap<String, Vec<u8>>, manifest: &Value) -> Self {
        let mut texts: BTreeMap<String, &[u8]> = BTreeMap::new();
        let mut names: HashMap<String, String> = HashMap::new();
        let mut sorted: Vec<&String> = files.keys().collect();
        sorted.sort();
        for name in sorted {
            let path = path_of(name);
            if path.is_empty() || name == "manifest.json" {
                continue;
            }
            names.entry(path.clone()).or_insert_with(|| name.clone());
            texts.entry(path).or_insert(&files[name]);
        }
        let rules = Rules::read(manifest, &texts);
        let mut places: BTreeMap<String, Option<Place>> = texts.keys().map(|path| (path.clone(), rules.settled(path))).collect();
        let stopped = Follow { texts: &texts, rules: &rules }.run(&mut places);
        let mut kept_at_top = Vec::new();
        let places: BTreeMap<String, Place> = places
            .into_iter()
            .map(|(path, place)| {
                let place = place.unwrap_or_else(|| {
                    if path.split('/').any(|part| part.starts_with('.')) {
                        Place::Back
                    } else if rules.top_is_backend && !stopped {
                        kept_at_top.push(names[&path].clone());
                        Place::Back
                    } else if is_paper(&path) {
                        Place::Front
                    } else {
                        Place::Unplaced
                    }
                });
                (path, place)
            })
            .collect();
        let withheld = places.keys().filter(|path| rules.is_withheld(path)).cloned().collect();
        ClientFiles { places, names, main: rules.main, withheld, kept_at_top, stopped }
    }

    /// The page the app opens on, in lower case, or "".
    pub fn main(&self) -> &str {
        &self.main
    }

    /// Whether the manifest's own `withhold` keeps this file (in lower case) on the server.
    pub fn is_withheld(&self, path: &str) -> bool {
        self.withheld.contains(path)
    }

    /// Every file, in lower case, with its place.
    pub fn places(&self) -> impl Iterator<Item = (&str, Place)> {
        self.places.iter().map(|(path, place)| (path.as_str(), *place))
    }

    /// The files that are the backend's because it starts at the top of the bundle and the
    /// pages are in a folder of their own, and for no other reason.
    pub fn kept_at_top(&self) -> &[String] {
        &self.kept_at_top
    }

    /// What to say of the files nothing places, with the lines of manifest.json that settle
    /// it, or nothing when every file has its place.
    pub fn unplaced_notice(&self) -> Option<String> {
        let unplaced: Vec<&String> =
            self.places.iter().filter(|(_, place)| **place == Place::Unplaced).map(|(path, _)| &self.names[path]).collect();
        if unplaced.is_empty() {
            return None;
        }
        // A folder stands for its files where none of them is the pages'.
        let mut front = HashSet::new();
        for (path, _) in self.places.iter().filter(|(_, place)| **place == Place::Front) {
            front.extend(path.match_indices('/').map(|(cut, _)| &path[..cut]));
        }
        let mut patterns: Vec<&str> = Vec::new();
        let mut seen = HashSet::new();
        for name in &unplaced {
            let own = name.match_indices('/').find(|(cut, _)| !front.contains(name[..*cut].to_ascii_lowercase().as_str()));
            let pattern = own.map_or(name.as_str(), |(cut, _)| &name[..=cut]);
            if seen.insert(pattern) {
                patterns.push(pattern);
            }
        }
        let line = serde_json::to_string(&patterns).unwrap_or_default();
        let (these, them) = if unplaced.len() == 1 { ("this file is", "it") } else { ("these files are", "them") };
        let why = if self.stopped {
            "The app has more script than is read to find what its pages load.".to_string()
        } else {
            format!("No page was found to load {them}.")
        };
        // A line too long to be read is no help: such an app wants a folder.
        let settle = if line.len() <= 2000 {
            format!(
                "\"withhold\": {line} keeps {them} on the server and ends this message. Leave out what visitors may \
                 have; \"withhold\": [] sends them everything named here. Or, with"
            )
        } else {
            "with".to_string()
        };
        let folder = self.names.get(&self.main).and_then(|main| main.rsplit_once('/')).map_or("public", |(folder, _)| folder);
        Some(format!(
            "nothing says who {these} for, and visitors are refused {them}: {}. {why} Say so in manifest.json: {settle} \
             the pages in a folder of their own, \"frontendRoot\": \"{folder}\" sends that folder alone.",
            some(&unplaced)
        ))
    }
}

/// The first few of a list of files, for a line in the log.
pub fn some<T: AsRef<str>>(names: &[T]) -> String {
    let first: Vec<&str> = names.iter().take(8).map(AsRef::as_ref).collect();
    let more = names.len() - first.len();
    first.join(", ") + &if more > 0 { format!(" and {more} more") } else { String::new() }
}

/// The folder an app's pages are in as the manifest says it, in its own case: `frontendRoot`,
/// or `frontend.root`, the container's other way to say it.
pub fn frontend_root(manifest: &Value) -> Option<String> {
    let root = match manifest.get("frontendRoot") {
        Some(Value::String(root)) => Some(root),
        _ => match manifest.get("frontend").and_then(|frontend| frontend.get("root")) {
            Some(Value::String(root)) => Some(root),
            _ => None,
        },
    };
    root.map(|root| normal(root)).filter(|root| !root.is_empty())
}

fn trim(text: &str) -> &str {
    text.trim_matches([' ', '\t', '\n', '\r', '\0', '\x0b'])
}

/// A path as the runtimes read one a manifest names: no empty or `.` segment, `..` taking the
/// one before it.
fn normal(path: &str) -> String {
    let mut parts: Vec<&str> = Vec::new();
    for part in trim(path).split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            _ => parts.push(part),
        }
    }
    parts.join("/")
}

/// `normal`, in lower case, as paths are compared.
fn path_of(path: &str) -> String {
    normal(path).to_ascii_lowercase()
}

fn text_of(value: Option<&Value>) -> String {
    value.and_then(Value::as_str).map(path_of).unwrap_or_default()
}

fn folder_of(path: &str) -> &str {
    path.rsplit_once('/').map_or("", |(folder, _)| folder)
}

fn has_ending(path: &str, endings: &[&str]) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    name.rsplit_once('.').is_some_and(|(_, ending)| endings.contains(&ending))
}

fn is_page(path: &str) -> bool {
    has_ending(path, &["html", "htm"])
}

fn is_inside(path: &str, folder: &str) -> bool {
    path.strip_prefix(folder).is_some_and(|rest| rest.starts_with('/'))
}

/// A project's own papers at the top. They say nothing of the app, so nobody is asked where
/// they belong.
fn is_paper(path: &str) -> bool {
    if matches!(path, "package.json" | "package-lock.json" | "tsconfig.json" | "jsconfig.json") {
        return true;
    }
    let name = path.strip_suffix(".md").or_else(|| path.strip_suffix(".txt")).unwrap_or(path);
    matches!(name, "readme" | "license" | "licence" | "changelog" | "notice")
}

/// Whether a pattern of `withhold` covers a path: the path itself, a folder (`notes/`), or a
/// name with `*` and `?` in it, which stand for any characters and for one.
fn covers(pattern: &str, path: &str) -> bool {
    if pattern.ends_with('/') {
        return path.starts_with(pattern);
    }
    if !pattern.contains(['*', '?']) {
        return pattern == path;
    }
    let (pattern, path): (Vec<char>, Vec<char>) = (pattern.chars().collect(), path.chars().collect());
    let (mut p, mut at) = (0, 0);
    // Where the last `*` was, and how far it reaches so far.
    let mut star: Option<(usize, usize)> = None;
    while at < path.len() {
        if pattern.get(p) == Some(&'*') {
            star = Some((p, at));
            p += 1;
        } else if pattern.get(p).is_some_and(|&c| c == '?' || c == path[at]) {
            p += 1;
            at += 1;
        } else if let Some((from, reached)) = star {
            star = Some((from, reached + 1));
            p = from + 1;
            at = reached + 1;
        } else {
            return false;
        }
    }
    pattern[p..].iter().all(|&c| c == '*')
}

/// What a manifest says of the files.
struct Rules {
    frontend_root: String,
    withhold: Option<Vec<String>>,
    backend_root: String,
    exact_private: HashSet<String>,
    /// Files the manifest names for the app itself: its icon and the like.
    named: HashSet<String>,
    main: String,
    /// The main page's own folder, where it is a front folder by its name (`app/dist`).
    main_folder: String,
    /// The backend is declared and has no folder of its own, so what lies beside it may be its
    /// files or the pages'.
    mixed: bool,
    /// It starts at the top of the bundle, and the main page is in a front folder: the top is
    /// the backend's own.
    top_is_backend: bool,
}

impl Rules {
    fn read(manifest: &Value, files: &BTreeMap<String, &[u8]>) -> Self {
        let frontend_root = frontend_root(manifest).unwrap_or_default().to_ascii_lowercase();
        let withhold = manifest.get("withhold").and_then(Value::as_array).map(|list| {
            list.iter()
                .filter_map(Value::as_str)
                .map(|pattern| path_of(pattern) + if pattern.trim_end().ends_with(['/', '\\']) { "/" } else { "" })
                .filter(|pattern| !pattern.is_empty() && pattern != "/")
                .collect::<Vec<String>>()
        });
        let mut named = HashSet::from(["permission.json".to_string()]);
        let runtime = manifest.get("applicationRuntime");
        for value in [manifest.get("icon"), manifest.get("thumbnail"), runtime.and_then(|runtime| runtime.get("entry"))] {
            named.insert(text_of(value));
        }

        let backend = manifest.get("backend");
        let of_backend = |key: &str| backend.and_then(|backend| backend.get(key));
        let entry = text_of(of_backend("entry"));
        let mut backend_root = text_of(of_backend("root"));
        if !of_backend("root").is_some_and(Value::is_string) {
            let folder = folder_of(&entry);
            if folder != frontend_root && !FRONT_FOLDERS.contains(&folder) {
                backend_root = folder.to_string();
            }
        }
        // One folder said to be both is the pages': what in it may not be served is known by its name.
        if backend_root == frontend_root {
            backend_root.clear();
        }
        let mut exact_private = HashSet::from([
            entry.clone(),
            text_of(manifest.get("server").and_then(|server| server.get("entry"))),
            text_of(manifest.get("ssrEntry")),
        ]);
        for database in manifest.get("databases").and_then(Value::as_array).into_iter().flatten() {
            let file = text_of(database.get("file"));
            if !file.is_empty() {
                exact_private.extend(["", "-wal", "-shm", "-journal"].map(|end| format!("{file}{end}")));
            }
            exact_private.insert(text_of(database.get("seedSql")));
            exact_private.insert(text_of(database.get("seedJson")));
            for migration in database.get("migrations").and_then(Value::as_array).into_iter().flatten() {
                exact_private.insert(text_of(migration.get("file")));
            }
        }

        let main = main_page(text_of(manifest.get("main")), of_backend("mode"), of_backend("runtime"), files, &exact_private);
        let folder = folder_of(&main);
        let own_folder = folder.rsplit('/').next().is_some_and(|last| FRONT_FOLDERS.contains(&last));
        let mixed = !entry.is_empty() && backend_root.is_empty();
        let top_is_backend = mixed
            && !entry.contains('/')
            && (own_folder || folder.split('/').next().is_some_and(|first| FRONT_FOLDERS.contains(&first)));
        let main_folder = if own_folder { folder.to_string() } else { String::new() };
        Rules { frontend_root, withhold, backend_root, exact_private, named, main, main_folder, mixed, top_is_backend }
    }

    fn is_withheld(&self, path: &str) -> bool {
        self.withhold.iter().flatten().any(|pattern| covers(pattern, path))
    }

    /// Where a file belongs by the manifest, its folder or its ending, or nothing when only
    /// what the pages load can tell.
    fn settled(&self, path: &str) -> Option<Place> {
        let front = |is: bool| Some(if is { Place::Front } else { Place::Back });
        if self.is_private(path) || self.is_withheld(path) {
            return front(false);
        }
        // What the manifest says is the whole answer: which files are the pages', which stay,
        // or which folder the backend is in.
        if !self.frontend_root.is_empty() {
            return front(is_inside(path, &self.frontend_root) || self.named.contains(path));
        }
        // `.well-known/` is for whoever asks this address about itself, and only a server that
        // has the address to itself is asked: the PHP hosts have no such rule.
        let plain = self.withhold.is_some()
            || !self.mixed
            || self.named.contains(path)
            || path == self.main
            || path.starts_with(".well-known/")
            || path.split_once('/').is_some_and(|(folder, _)| FRONT_FOLDERS.contains(&folder))
            || !self.main_folder.is_empty() && is_inside(path, &self.main_folder)
            || has_ending(path, PAGE_ASSETS);
        plain.then_some(Place::Front)
    }

    /// The backend's own folders and files, and what no visitor of any app is sent.
    fn is_private(&self, path: &str) -> bool {
        self.exact_private.contains(path)
            || !self.backend_root.is_empty() && (path == self.backend_root || is_inside(path, &self.backend_root))
            || path != "permission.json" && crate::container_backend::is_private_static_path(path)
    }
}

/// The page the app opens on, found as the container finds it when the manifest names none
/// that is there, or names a file of the backend's.
fn main_page(
    main: String,
    mode: Option<&Value>,
    runtime: Option<&Value>,
    files: &BTreeMap<String, &[u8]>,
    private: &HashSet<String>,
) -> String {
    for path in [main.as_str(), "index.html", "app.html"] {
        if files.contains_key(path) && !private.contains(path) {
            return path.to_string();
        }
    }
    if mode.and_then(Value::as_str) == Some("ssr") || runtime.and_then(Value::as_str) == Some("php") {
        return String::new();
    }
    files.keys().filter(|path| is_page(path)).min_by_key(|path| (path.contains('/'), path.as_str())).cloned().unwrap_or_default()
}

// ── What the pages load ──

/// How a page or a script names a file.
#[derive(Clone, Copy, PartialEq, Eq)]
enum How {
    /// `src` or `href` in the markup.
    Link,
    Import,
    Fetch,
    Worker,
    /// `new URL('x', import.meta.url)`.
    Url,
}

struct Follow<'a> {
    texts: &'a BTreeMap<String, &'a [u8]>,
    rules: &'a Rules,
}

/// The folders an address is looked for in.
type Folders = Rc<[String]>;

impl<'a> Follow<'a> {
    /// Mark the files a page loads: named by a `src` or `href` in its markup, or by an import, a
    /// fetch, a Worker or a `new URL` in a script reached that way. Nothing is run, so a name a
    /// script puts together is not found; and a name that is only text, in a page or in a
    /// string, is none. Answers whether something was left unread.
    fn run(&self, places: &mut BTreeMap<String, Option<Place>>) -> bool {
        let mut open: HashSet<String> = places.iter().filter(|(_, place)| place.is_none()).map(|(path, _)| path.clone()).collect();
        let own = |path: &str| -> Folders { Rc::from([folder_of(path).to_string()]) };
        let mut queue: std::collections::VecDeque<(&'a str, Folders)> = Default::default();
        let mut seen: HashSet<&'a str> = HashSet::new();
        if let Some((main, _)) = self.texts.get_key_value(&self.rules.main).filter(|(main, _)| is_page(main)) {
            seen.insert(main);
            queue.push_back((main, own(main)));
        }
        for path in self.texts.keys().filter(|path| is_page(path) && places[*path] == Some(Place::Front)) {
            if seen.insert(path) {
                queue.push_back((path, own(path)));
            }
        }
        let mut server_pages = self.texts.keys().filter(|path| has_ending(path, SERVER_PAGES));
        let (mut left, mut names, mut stopped) = (MAX_TEXT, 0, false);
        while !open.is_empty() {
            // The pages themselves first. What a server fills in comes last: a library of its
            // own can hold a great deal.
            let (path, folders) = match queue.pop_front() {
                Some(next) => next,
                None => match server_pages.next() {
                    Some(page) if seen.insert(page) => (page.as_str(), Rc::from([folder_of(page).to_string(), String::new()])),
                    Some(_) => continue,
                    None => break,
                },
            };
            let text = self.texts[path];
            if text.len() > left {
                stopped = true;
                continue;
            }
            left -= text.len();
            let is_script = has_ending(path, SCRIPTS);
            let mut loads = Loads { found: Vec::new(), most: MAX_NAMES + 1 - names };
            if is_script {
                loads.of_script(text);
            } else {
                loads.of_page(text);
            }
            for (how, name) in loads.found {
                names += 1;
                if names > MAX_NAMES {
                    return true;
                }
                let beside_script = is_script && matches!(how, How::Import | How::Url);
                let found = self.find(how, &name, if beside_script { own(path) } else { folders.clone() });
                let Some(found) = found.filter(|found| places[*found] != Some(Place::Back)) else { continue };
                places.insert(found.to_string(), Some(Place::Front));
                open.remove(found);
                if is_page(found) {
                    if seen.insert(found) {
                        queue.push_back((found, own(found)));
                    }
                } else if has_ending(found, SCRIPTS) && seen.insert(found) {
                    // A script's own addresses are read from the page that loads it. A worker is
                    // a page of its own: what it fetches is beside it.
                    let from = if matches!(how, How::Worker | How::Url) { own(found) } else { folders.clone() };
                    queue.push_back((found, from));
                }
            }
        }
        stopped
    }

    /// The file an address names, seen from the first of these folders that has it.
    fn find(&self, how: How, name: &[u8], folders: Folders) -> Option<&'a str> {
        let cut = name.iter().position(|b| matches!(b, b'?' | b'#')).unwrap_or(name.len());
        let name = String::from_utf8_lossy(&name[..cut]);
        let name = trim(&name);
        if name.is_empty() || name.len() > 1024 || name.starts_with("//") || has_scheme(name) {
            return None;
        }
        // `react` is a package, not a file.
        if how == How::Import && !["/", "./", "../"].iter().any(|start| name.starts_with(start)) {
            return None;
        }
        let name = percent_decoded(name);
        let endings = match how {
            How::Import => IMPORT_ENDINGS,
            How::Link => &["", "/index.html"],
            _ => &[""],
        };
        let top: Folders = Rc::from([String::new()]);
        let folders = if name.starts_with('/') { top } else { folders };
        for folder in folders.iter() {
            let path = path_of(&format!("{folder}/{name}"));
            for ending in endings {
                if let Some((path, _)) = self.texts.get_key_value(&format!("{path}{ending}")) {
                    return Some(path);
                }
            }
        }
        None
    }
}

fn has_scheme(name: &str) -> bool {
    name.split_once(':').is_some_and(|(scheme, _)| {
        scheme.starts_with(|c: char| c.is_ascii_alphabetic())
            && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '.' | '-'))
    })
}

fn percent_decoded(name: &str) -> String {
    let bytes = name.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        let hex = |at: usize| bytes.get(at).and_then(|b| (*b as char).to_digit(16));
        match (bytes[at], hex(at + 1), hex(at + 2)) {
            (b'%', Some(high), Some(low)) => {
                out.push((high * 16 + low) as u8);
                at += 3;
            }
            (byte, ..) => {
                out.push(byte);
                at += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn is_space(byte: u8) -> bool {
    matches!(byte, b' ' | b'\t'..=b'\r')
}

/// A byte of a name in a script. What is not ASCII is one.
fn is_word(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || matches!(byte, b'_' | b'$') || byte > 127
}

/// Where `byte` or the end is, from `at` on.
fn until(text: &[u8], at: usize, stops: impl Fn(u8) -> bool) -> usize {
    text.get(at..).and_then(|rest| rest.iter().position(|&b| stops(b))).map_or(text.len(), |found| at + found)
}

fn find_from(text: &[u8], needle: &[u8], at: usize) -> Option<usize> {
    text.get(at..)?.windows(needle.len()).position(|part| part.eq_ignore_ascii_case(needle)).map(|found| at + found)
}

/// The addresses a page or a script has written out, `most` at most.
struct Loads {
    found: Vec<(How, Vec<u8>)>,
    most: usize,
}

impl Loads {
    fn is_full(&self) -> bool {
        self.found.len() >= self.most
    }

    fn add(&mut self, how: How, name: &[u8]) {
        if !self.is_full() {
            self.found.push((how, name.to_vec()));
        }
    }

    /// What a page's markup names in a `src` or `href`, and what the scripts written in it load.
    /// A comment, a style sheet and the text between tags name nothing. One pass, however the
    /// page is broken.
    fn of_page(&mut self, html: &[u8]) {
        let mut at = 0;
        while !self.is_full() {
            at = until(html, at, |b| b == b'<');
            if at >= html.len() {
                return;
            }
            if html[at..].starts_with(b"<!--") {
                match find_from(html, b"-->", at + 4) {
                    Some(end) => at = end,
                    None => return,
                }
                continue;
            }
            at += 1;
            if !html.get(at).is_some_and(u8::is_ascii_alphabetic) {
                continue;
            }
            let from = at;
            at = until(html, at, |b| !(b.is_ascii_alphanumeric() || matches!(b, b':' | b'-')));
            let tag = html[from..at].to_ascii_lowercase();
            let mut kind = String::new();
            while let Some((name, value, next)) = attribute(html, at) {
                at = next;
                let Some(value) = value else { continue };
                if name.eq_ignore_ascii_case(b"src") || name.eq_ignore_ascii_case(b"href") {
                    self.add(How::Link, value);
                } else if name.eq_ignore_ascii_case(b"type") {
                    kind = trim(&String::from_utf8_lossy(value)).to_ascii_lowercase();
                }
            }
            if !matches!(tag.as_slice(), b"script" | b"style" | b"title" | b"textarea" | b"xmp") {
                continue;
            }
            let end = find_from(html, &[b"</", tag.as_slice()].concat(), at).unwrap_or(html.len());
            if tag == b"script" && (kind.is_empty() || kind == "module" || kind.ends_with("javascript")) {
                self.of_script(&html[at..end]);
            }
            at = end;
        }
    }

    /// What a script loads: `import … from 'x'`, `import 'x'`, `export … from 'x'`,
    /// `import('x')`, `fetch('x')`, `new Worker('x')` and `new URL('x', import.meta.url)`, each
    /// with the address written out. A comment or a string that shows such a line is none.
    fn of_script(&mut self, js: &[u8]) {
        // For each `${` that is open, the braces open inside it.
        let mut inserts: Vec<usize> = Vec::new();
        let mut at = 0;
        while at < js.len() && !self.is_full() {
            match js[at] {
                // To its end, or the line's: an apostrophe in the text of a tag opens no string.
                quote @ (b'"' | b'\'') => at = past_string(js, at, quote),
                b'/' => at = past_slash(js, at),
                b'`' => at = past_template(js, at, &mut inserts),
                b'{' => {
                    if let Some(open) = inserts.last_mut() {
                        *open += 1;
                    }
                    at += 1;
                }
                b'}' => match inserts.last_mut() {
                    // The insert ends, and the template it is in goes on.
                    Some(0) => {
                        inserts.pop();
                        at = past_template(js, at, &mut inserts);
                    }
                    Some(open) => {
                        *open -= 1;
                        at += 1;
                    }
                    None => at += 1,
                },
                b'i' | b'f' | b'n' => match keyword(js, at) {
                    Some(word) => {
                        at += word.len();
                        if let Some((how, name, next)) = load(js, at, word) {
                            self.add(how, name);
                            at = next;
                        }
                    }
                    None => at += 1,
                },
                _ => at += 1,
            }
        }
    }
}

/// The attribute that begins at `at`: its name, its value where it has one, and where it ends.
fn attribute(html: &[u8], at: usize) -> Option<(&[u8], Option<&[u8]>, usize)> {
    let from = until(html, at, |b| !(is_space(b) || b == b'/'));
    let first = *html.get(from)?;
    if first == b'>' {
        return None;
    }
    let to = if first == b'=' { from + 1 } else { until(html, from, |b| is_space(b) || matches!(b, b'/' | b'>' | b'=')) };
    let name = &html[from..to];
    let equals = until(html, to, |b| !is_space(b));
    if html.get(equals) != Some(&b'=') {
        return Some((name, None, to));
    }
    let start = until(html, equals + 1, |b| !is_space(b));
    let (start, end, next) = match html.get(start) {
        Some(&quote @ (b'"' | b'\'')) => {
            let end = until(html, start + 1, |b| b == quote);
            (start + 1, end, end + 1)
        }
        _ => {
            let end = until(html, start, |b| is_space(b) || matches!(b, b'>' | b'"' | b'\''));
            (start, end, end)
        }
    };
    // An empty one that is not in quotes, and one whose quote never closes, are none.
    if next > html.len() || next == start {
        return Some((name, None, to));
    }
    Some((name, Some(&html[start..end]), next))
}

/// `import`, `from`, `new` or `fetch` at `at`, as a word of its own: not a part of a longer
/// one, nor a property (`store.fetch`, but `window.fetch` is the page's own).
fn keyword(js: &[u8], at: usize) -> Option<&'static [u8]> {
    let words: [&'static [u8]; 4] = [b"import", b"from", b"new", b"fetch"];
    let word = words.into_iter().find(|word| js[at..].starts_with(word))?;
    if js.get(at + word.len()).is_some_and(|&next| is_word(next)) {
        return None;
    }
    let before = &js[..at];
    match before.last() {
        Some(b'.') if word == b"fetch" => {
            let owners: [&[u8]; 3] = [b"window.", b"self.", b"globalThis."];
            owners.iter().any(|owner| {
                before.strip_suffix(*owner).is_some_and(|rest| !rest.last().is_some_and(|b| b.is_ascii_alphanumeric() || *b == b'_'))
            })
        }
        Some(&last) => !is_word(last) && last != b'.',
        None => true,
    }
    .then_some(word)
}

/// The address loaded by the words after `word`, which ends at `at`, and where that ends.
fn load<'a>(js: &'a [u8], at: usize, word: &[u8]) -> Option<(How, &'a [u8], usize)> {
    // `( 'x'` and then a comma or the closing bracket.
    let called = |at: usize| {
        let open = past_gap(js, at);
        let (name, end) = (js.get(open) == Some(&b'(')).then(|| written(js, past_gap(js, open + 1)))??;
        let end = past_gap(js, end);
        matches!(js.get(end), Some(b',' | b')')).then_some((name, end))
    };
    match word {
        b"import" => called(at).or_else(|| written(js, past_gap(js, at))).map(|(name, end)| (How::Import, name, end)),
        b"from" => written(js, past_gap(js, at)).map(|(name, end)| (How::Import, name, end)),
        b"fetch" => called(at).map(|(name, end)| (How::Fetch, name, end)),
        _ => {
            let class = until(js, at, |b| !is_space(b));
            if class > at && js[class..].starts_with(b"Worker") {
                return called(class + 6).map(|(name, end)| (How::Worker, name, end));
            }
            if class > at && js[class..].starts_with(b"URL") {
                let (name, end) = called(class + 3)?;
                let base = past_gap(js, end + 1);
                let here = b"import.meta.url";
                return (js[end] == b',' && js[base..].starts_with(here)).then_some((How::Url, name, base + here.len()));
            }
            None
        }
    }
}

/// Past white space and short comments.
fn past_gap(js: &[u8], mut at: usize) -> usize {
    loop {
        at = until(js, at, |b| !is_space(b));
        if !js[at..].starts_with(b"/*") {
            return at;
        }
        let end = until(js, at + 2, |b| b == b'*');
        if end - at - 2 > 300 || js.get(end + 1) != Some(&b'/') {
            return at;
        }
        at = end + 2;
    }
}

/// The address written out at `at`, in any of the three quotes and with nothing in it that
/// would have to be worked out, and where it ends.
fn written(js: &[u8], at: usize) -> Option<(&[u8], usize)> {
    let quote = *js.get(at).filter(|b| matches!(b, b'"' | b'\'' | b'`'))?;
    let from = at + 1;
    let reach = &js[..js.len().min(from + 1025)];
    let end = until(reach, from, |b| b == quote || matches!(b, b'\\' | b'\n') || quote == b'`' && b == b'$');
    (end > from && js.get(end) == Some(&quote)).then(|| (&js[from..end], end + 1))
}

fn past_string(js: &[u8], at: usize, quote: u8) -> usize {
    let mut at = at + 1;
    loop {
        at = until(js, at, |b| b == quote || matches!(b, b'\\' | b'\n'));
        if js.get(at) != Some(&b'\\') {
            return at + 1;
        }
        at += 2;
    }
}

/// Past the text of a template from `at`, to its end or into the first `${` in it.
fn past_template(js: &[u8], at: usize, inserts: &mut Vec<usize>) -> usize {
    let mut at = at + 1;
    loop {
        at = until(js, at, |b| matches!(b, b'`' | b'\\' | b'$'));
        match js.get(at) {
            None | Some(b'`') => return at + 1,
            Some(b'\\') => at += 2,
            _ if js.get(at + 1) == Some(&b'{') => {
                inserts.push(0);
                return at + 2;
            }
            _ => at += 1,
        }
    }
}

/// Past the comment, the regular expression or the division that the `/` at `at` begins.
fn past_slash(js: &[u8], at: usize) -> usize {
    match js.get(at + 1) {
        Some(b'/') => return until(js, at, |b| b == b'\n'),
        Some(b'*') => return find_from(js, b"*/", at + 2).map_or(js.len(), |end| end + 2),
        _ => {}
    }
    // After a value it divides. `</` ends a tag.
    let before = js[..at].iter().rposition(|&b| !is_space(b)).map_or(&js[..0], |last| &js[..=last]);
    let keywords: [&[u8]; 14] = [
        b"return", b"typeof", b"case", b"in", b"of", b"delete", b"void", b"throw", b"new", b"else", b"do", b"instanceof",
        b"yield", b"await",
    ];
    let divides = match before.last() {
        Some(&last) if is_word(last) => !keywords.iter().any(|word| {
            before.strip_suffix(*word).is_some_and(|rest| !rest.last().is_some_and(|&b| b == b'.' || is_word(b)))
        }),
        Some(b')' | b']' | b'}' | b'"' | b'\'' | b'`' | b'<') => true,
        _ => before.ends_with(b"++") || before.ends_with(b"--"),
    };
    if divides {
        return at + 1;
    }
    let mut at = at + 1;
    let mut class = false;
    loop {
        at = until(js, at, |b| matches!(b, b'\\' | b'\n') || if class { b == b']' } else { matches!(b, b'/' | b'[') });
        match js.get(at) {
            None => return js.len(),
            Some(b'/') => return at + 1,
            // None is written over two lines, so this was not one.
            Some(b'\n') => return at,
            Some(b'\\') => at += 2,
            Some(&other) => {
                class = other == b'[';
                at += 1;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn shared() -> Value {
        let file = concat!(env!("CARGO_MANIFEST_DIR"), "/../softn-api/test/withheld-files.json");
        serde_json::from_str(&std::fs::read_to_string(file).expect("the shared list of cases")).unwrap()
    }

    fn placed(manifest: &Value, files: &[(&str, &str)]) -> ClientFiles {
        let files = files.iter().map(|(name, text)| (name.to_string(), text.as_bytes().to_vec())).collect();
        ClientFiles::new(&files, manifest)
    }

    fn place(files: &ClientFiles, name: &str) -> Place {
        files.places().find(|(path, _)| *path == name.to_ascii_lowercase()).expect(name).1
    }

    fn mixed_app() -> Value {
        serde_json::json!({ "main": "index.html", "backend": { "runtime": "javascript", "entry": "server.js", "mode": "api" } })
    }

    /// The cases every host that keeps a backend answers alike.
    #[test]
    fn the_shared_cases_are_placed_as_they_say() {
        let shared = shared();
        let list = |key: &str| -> Vec<String> { serde_json::from_value(shared[key].clone()).unwrap() };
        assert_eq!(list("frontFolders"), FRONT_FOLDERS);
        assert_eq!(list("pageAssets"), PAGE_ASSETS);
        assert_eq!(shared["limits"], serde_json::json!({ "text": MAX_TEXT, "names": MAX_NAMES }));

        let cases = shared["cases"].as_array().unwrap();
        assert!(cases.len() > 20);
        let mut wrong = Vec::new();
        for case in cases {
            let files = case["files"].as_object().unwrap();
            let texts: Vec<(&str, &str)> = files.iter().map(|(name, file)| (name.as_str(), file[1].as_str().unwrap())).collect();
            let placed = placed(&case["manifest"], &texts);
            for (name, file) in files {
                let is = match place(&placed, name) {
                    Place::Front => "front",
                    Place::Back => "back",
                    Place::Unplaced => "unplaced",
                };
                if file[0] != is {
                    wrong.push(format!("{}: {name} is {is}, not {}", case["name"], file[0]));
                }
            }
        }
        assert!(wrong.is_empty(), "{}", wrong.join("\n"));
    }

    /// The notice names the files and gives the line that settles them, and with that line in
    /// the manifest there is no more to say.
    #[test]
    fn the_notice_gives_the_line_that_settles_it() {
        let files = [
            ("index.html", "<script src=\"lib/app.js\"></script>"),
            ("lib/app.js", ""),
            ("lib/Db.js", ""),
            ("routes/users.js", ""),
            ("routes/admin/keys.js", ""),
            ("customers.csv", ""),
            ("server.js", ""),
        ];
        let mut manifest = mixed_app();
        let notice = placed(&manifest, &files).unplaced_notice().expect("four files have no place");
        assert!(notice.contains("customers.csv, lib/Db.js, routes/admin/keys.js, routes/users.js. No page"), "{notice}");
        let (_, line) = notice.split_once("\"withhold\": ").unwrap();
        let (line, _) = line.split_once(" keeps them").unwrap();
        assert_eq!(line, r#"["customers.csv","lib/Db.js","routes/"]"#);
        manifest["withhold"] = serde_json::from_str(line).unwrap();
        let settled = placed(&manifest, &files);
        assert_eq!(settled.unplaced_notice(), None);
        assert_eq!((place(&settled, "lib/Db.js"), place(&settled, "lib/app.js")), (Place::Back, Place::Front));

        manifest["withhold"] = serde_json::json!([]);
        assert_eq!(place(&placed(&manifest, &files), "customers.csv"), Place::Front);
    }

    /// Reading stops at a limit, and what was not read is said: a file too large is passed
    /// over, and those after it are read.
    #[test]
    fn what_is_too_large_to_read_is_passed_over_and_said() {
        let large = format!("import './unread.js'; //{}", "x".repeat(MAX_TEXT));
        let files = [
            ("public/index.html", "<script src=\"../large.js\"></script><script src=\"../small.js\"></script>"),
            ("large.js", large.as_str()),
            ("small.js", "import './read.js'"),
            ("read.js", ""),
            ("unread.js", ""),
            ("server.js", ""),
        ];
        let mut manifest = mixed_app();
        manifest["main"] = "public/index.html".into();
        let read = placed(&manifest, &files);
        assert_eq!((place(&read, "large.js"), place(&read, "read.js")), (Place::Front, Place::Front));
        assert_eq!(place(&read, "unread.js"), Place::Unplaced, "not said to be the backend's: a page may load it");
        assert!(read.unplaced_notice().unwrap().contains("more script than is read"));

        let many = "import './a.js';".repeat(MAX_NAMES + 1);
        let read = placed(&mixed_app(), &[("index.html", "<script src=\"m.js\"></script>"), ("m.js", &many), ("server.js", ""), ("b.js", "")]);
        assert!(read.unplaced_notice().unwrap().contains("more script than is read"));
    }

    /// Text made to be slow to read takes as long as any other of its size.
    #[test]
    fn hostile_text_is_read_in_one_pass() {
        for (page, part) in [
            (true, "<script>"), (true, "<a b=\""), (true, "<a b='x\" "), (true, "<!--"), (true, "<title>"), (true, "< a"),
            (false, "import"), (false, "import/* */"), (false, "import   "), (false, "new "), (false, "`${"), (false, "/["),
            (false, "`${{"), (false, "   /"), (false, "from'x"), (false, "fetch(\"x"), (false, "\\\""), (false, "/*"),
        ] {
            let text = part.repeat(4 * 1024 * 1024 / part.len());
            let started = std::time::Instant::now();
            let mut loads = Loads { found: Vec::new(), most: MAX_NAMES };
            if page {
                loads.of_page(text.as_bytes());
            } else {
                loads.of_script(text.as_bytes());
            }
            assert!(started.elapsed() < std::time::Duration::from_secs(10), "{part:?} took {:?}", started.elapsed());
        }
    }

    /// One folder said to be the pages' and the backend's, as a PHP app with everything in
    /// `public/` says it: its pages are served, and its scripts are private by their names.
    #[test]
    fn a_folder_that_is_both_the_pages_and_the_backends_is_the_pages() {
        let manifest = serde_json::json!({ "frontendRoot": "public", "backend": { "runtime": "php", "entry": "public/index.php", "root": "public" } });
        let files = placed(&manifest, &[("public/index.php", ""), ("public/site.css", ""), ("public/app.js", ""), ("lib.js", "")]);
        assert_eq!((place(&files, "public/site.css"), place(&files, "public/app.js")), (Place::Front, Place::Front));
        assert_eq!((place(&files, "public/index.php"), place(&files, "lib.js")), (Place::Back, Place::Back));
    }
}
