//! A small, purpose-built Typst compiler for typst.local.
//!
//! It wraps the official `typst` crates and exposes what the editor needs:
//! compilation with diagnostics, per-page SVG, PDF export, click-to-source
//! (`typst-ide::jump_from_click`), cursor-to-preview, autocompletion, and a
//! frame-tree hit test used by the layout devtools.

use std::collections::HashMap;
use std::sync::Mutex;

use serde::Serialize;
use typst::diag::{FileError, FileResult, PackageError, Severity, SourceDiagnostic};
use typst::foundations::{Bytes, Datetime, Label, Selector, Value};
use typst::layout::{Abs, Frame, FrameItem, Point, Size, Transform};
use typst_layout::PagedDocument;
use typst::syntax::package::PackageSpec;
use typst::syntax::{FileId, LinkedNode, RootedPath, Side, Source, Span, SyntaxKind, VirtualPath, VirtualRoot};
use typst::text::{Font, FontBook};
use typst::utils::LazyHash;
use typst::{Library, LibraryExt, World, WorldExt};
use typst::introspection::Introspector;
use typst_ide::IdeWorld;
use wasm_bindgen::prelude::*;

// ---------------------------------------------------------------------------
// World

/// JS callback: (namespace, name, version) => Uint8Array | null (a .tar.gz)
struct PackageFetcher(js_sys::Function);
// SAFETY: wasm32-unknown-unknown without threads is single-threaded.
unsafe impl Send for PackageFetcher {}
unsafe impl Sync for PackageFetcher {}

struct FileSlot {
    bytes: Bytes,
    source: Option<Source>,
}

struct TWorld {
    library: LazyHash<Library>,
    book: LazyHash<FontBook>,
    fonts: Vec<Font>,
    main: Option<FileId>,
    files: Mutex<HashMap<FileId, FileSlot>>,
    packages: Mutex<HashMap<PackageSpec, bool>>,
    fetcher: Option<PackageFetcher>,
}

fn project_id(path: &str) -> Option<FileId> {
    let vpath = VirtualPath::new(path).ok()?;
    Some(RootedPath::new(VirtualRoot::Project, vpath).intern())
}

fn id_path(id: FileId) -> (Option<String>, String) {
    let rooted = id.get();
    let pkg = rooted.package().map(|p| p.to_string());
    (pkg, rooted.vpath().get_with_slash().to_string())
}

impl TWorld {
    fn ensure_package(&self, spec: &PackageSpec) -> FileResult<()> {
        if let Some(ok) = self.packages.lock().unwrap().get(spec) {
            return if *ok {
                Ok(())
            } else {
                Err(FileError::Package(PackageError::NotFound(spec.clone())))
            };
        }
        let Some(fetcher) = &self.fetcher else {
            return Err(FileError::Package(PackageError::NotFound(spec.clone())));
        };
        let res = fetcher.0.call3(
            &JsValue::NULL,
            &JsValue::from_str(&spec.namespace),
            &JsValue::from_str(&spec.name),
            &JsValue::from_str(&spec.version.to_string()),
        );
        let data = match res {
            Ok(v) if v.is_instance_of::<js_sys::Uint8Array>() => js_sys::Uint8Array::from(v).to_vec(),
            _ => {
                self.packages.lock().unwrap().insert(spec.clone(), false);
                return Err(FileError::Package(PackageError::NotFound(spec.clone())));
            }
        };
        let decoder = flate2::read::GzDecoder::new(&data[..]);
        let mut archive = tar::Archive::new(decoder);
        let mut files = self.files.lock().unwrap();
        let entries = archive
            .entries()
            .map_err(|e| FileError::Package(PackageError::MalformedArchive(Some(e.to_string().into()))))?;
        for entry in entries {
            let Ok(mut entry) = entry else { continue };
            if !entry.header().entry_type().is_file() {
                continue;
            }
            let Ok(path) = entry.path() else { continue };
            let path = path.to_string_lossy().replace('\\', "/");
            let mut buf = Vec::new();
            use std::io::Read;
            if entry.read_to_end(&mut buf).is_err() {
                continue;
            }
            let Ok(vpath) = VirtualPath::new(&format!("/{path}")) else { continue };
            let id = RootedPath::new(VirtualRoot::Package(spec.clone()), vpath).intern();
            files.insert(id, FileSlot { bytes: Bytes::new(buf), source: None });
        }
        self.packages.lock().unwrap().insert(spec.clone(), true);
        Ok(())
    }

    fn slot<T>(&self, id: FileId, f: impl FnOnce(&mut FileSlot) -> FileResult<T>) -> FileResult<T> {
        if let Some(spec) = id.get().package() {
            self.ensure_package(spec)?;
        }
        let mut files = self.files.lock().unwrap();
        match files.get_mut(&id) {
            Some(slot) => f(slot),
            None => Err(FileError::NotFound(id.get().vpath().get_without_slash().into())),
        }
    }
}

impl World for TWorld {
    fn library(&self) -> &LazyHash<Library> {
        &self.library
    }
    fn book(&self) -> &LazyHash<FontBook> {
        &self.book
    }
    fn main(&self) -> FileId {
        self.main.expect("main file not set")
    }
    fn source(&self, id: FileId) -> FileResult<Source> {
        self.slot(id, |slot| {
            if let Some(src) = &slot.source {
                return Ok(src.clone());
            }
            let text = std::str::from_utf8(slot.bytes.as_slice()).map_err(|_| FileError::InvalidUtf8)?;
            let src = Source::new(id, text.trim_start_matches('\u{feff}').to_string());
            slot.source = Some(src.clone());
            Ok(src)
        })
    }
    fn file(&self, id: FileId) -> FileResult<Bytes> {
        self.slot(id, |slot| Ok(slot.bytes.clone()))
    }
    fn font(&self, index: usize) -> Option<Font> {
        self.fonts.get(index).cloned()
    }
    fn today(&self, offset: Option<typst::foundations::Duration>) -> Option<Datetime> {
        let d = js_sys::Date::new_0();
        let ms = d.get_time() + offset.map(|o| o.hours()).unwrap_or(0.0) * 3_600_000.0;
        let d = js_sys::Date::new(&JsValue::from_f64(ms));
        Datetime::from_ymd(d.get_utc_full_year() as i32, d.get_utc_month() as u8 + 1, d.get_utc_date() as u8)
    }
}

impl IdeWorld for TWorld {
    fn upcast(&self) -> &dyn World {
        self
    }
}

// ---------------------------------------------------------------------------
// serialisation helpers

#[derive(Serialize)]
struct Diag {
    severity: &'static str,
    package: String,
    path: String,
    /// "startLine:startCol-endLine:endCol", 0-based, UTF-16 columns
    range: String,
    message: String,
    hints: Vec<String>,
}

#[derive(Serialize, Clone)]
struct Loc {
    path: String,
    package: Option<String>,
    line: usize,
    col: usize,
    offset: usize,
}

fn utf16_line_col(src: &Source, byte: usize) -> (usize, usize) {
    let lines = src.lines();
    let line = lines.byte_to_line(byte).unwrap_or(0);
    let start = lines.line_to_byte(line).unwrap_or(0);
    let a = lines.byte_to_utf16(byte).unwrap_or(0);
    let b = lines.byte_to_utf16(start).unwrap_or(0);
    (line, a.saturating_sub(b))
}

fn span_loc(world: &TWorld, span: Span) -> Option<Loc> {
    let id = span.id()?;
    let range = world.range(span)?;
    let src = world.source(id).ok()?;
    let (line, col) = utf16_line_col(&src, range.start);
    let (package, path) = id_path(id);
    Some(Loc { path, package, line, col, offset: src.lines().byte_to_utf16(range.start).unwrap_or(0) })
}

fn diag(world: &TWorld, d: &SourceDiagnostic) -> Diag {
    let mut out = Diag {
        severity: match d.severity {
            Severity::Error => "error",
            Severity::Warning => "warning",
        },
        package: String::new(),
        path: String::new(),
        range: "0:0-0:0".into(),
        message: d.message.to_string(),
        hints: d.hints.iter().map(|h| h.v.to_string()).collect(),
    };
    let mut span = d.span;
    // errors in a package: point at the first trace frame in the project
    if let (Some(id), Some(range)) = (span.id(), world.range(span)) {
        if id.get().package().is_some() {
            if let Some(t) = d.trace.iter().find(|t| t.span.id().is_some_and(|i| i.get().package().is_none())) {
                out.message = format!("{} (in package {})", out.message, id.get().package().unwrap());
                span = t.span.into();
            }
        }
        let _ = range;
    }
    if let (Some(id), Some(range)) = (span.id(), world.range(span)) {
        let (pkg, path) = id_path(id);
        out.package = pkg.unwrap_or_default();
        out.path = path;
        if let Ok(src) = world.source(id) {
            let (sl, sc) = utf16_line_col(&src, range.start);
            let (el, ec) = utf16_line_col(&src, range.end);
            out.range = format!("{sl}:{sc}-{el}:{ec}");
        }
    }
    out
}

fn to_js<T: Serialize>(v: &T) -> String {
    serde_json::to_string(v).unwrap_or_else(|_| "null".into())
}

// ---------------------------------------------------------------------------
// inspector

#[derive(Serialize, Clone)]
struct Hit {
    kind: String,
    /// callee or element name when known (e.g. "block", "table")
    name: Option<String>,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    loc: Option<Loc>,
    /// source snippet of the call that produced this item (args)
    snippet: Option<String>,
    detail: Option<String>,
}

fn bbox(ts: Transform, w: Abs, h: Abs) -> (f64, f64, f64, f64) {
    let pts = [
        Point::zero().transform(ts),
        Point::new(w, Abs::zero()).transform(ts),
        Point::new(Abs::zero(), h).transform(ts),
        Point::new(w, h).transform(ts),
    ];
    let xs = pts.iter().map(|p| p.x.to_pt());
    let ys = pts.iter().map(|p| p.y.to_pt());
    let (x0, x1) = xs.fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(v), b.max(v)));
    let ys: Vec<f64> = ys.collect();
    let (y0, y1) = ys.iter().fold((f64::MAX, f64::MIN), |(a, b), v| (a.min(*v), b.max(*v)));
    (x0, y0, x1 - x0, y1 - y0)
}

/// Name of the function call a span sits in (e.g. `block` for `#block(...)`)
fn callee_of(world: &TWorld, span: Span) -> (Option<String>, Option<String>) {
    let Some(id) = span.id() else { return (None, None) };
    let Ok(src) = world.source(id) else { return (None, None) };
    let Some(node) = src.find(span) else { return (None, None) };
    let mut cur: Option<LinkedNode> = Some(node);
    while let Some(n) = cur {
        match n.kind() {
            SyntaxKind::FuncCall => {
                let callee = n.children().next().map(|c| c.get().full_text().to_string());
                let args = n.children().find(|c| c.kind() == SyntaxKind::Args).map(|a| {
                    let t = a.get().full_text().to_string();
                    let t = t.split_whitespace().collect::<Vec<_>>().join(" ");
                    if t.chars().count() > 140 { format!("{}…", t.chars().take(140).collect::<String>()) } else { t }
                });
                return (callee, args);
            }
            SyntaxKind::Heading => return (Some("heading".into()), None),
            SyntaxKind::Equation => return (Some("math.equation".into()), None),
            SyntaxKind::Raw => return (Some("raw".into()), None),
            SyntaxKind::ListItem => return (Some("list.item".into()), None),
            SyntaxKind::EnumItem => return (Some("enum.item".into()), None),
            SyntaxKind::Markup | SyntaxKind::ContentBlock if n.parent().is_none() => break,
            _ => {}
        }
        cur = n.parent().cloned();
    }
    (None, None)
}

struct Inspector<'a> {
    world: &'a TWorld,
    click: Point,
    chain: Vec<Hit>,
}

impl Inspector<'_> {
    fn leaf(&mut self, kind: &str, span: Span, ts: Transform, w: Abs, h: Abs, detail: Option<String>) {
        let (x, y, bw, bh) = bbox(ts, w, h);
        let p = (self.click.x.to_pt(), self.click.y.to_pt());
        if !(p.0 >= x - 0.5 && p.0 <= x + bw + 0.5 && p.1 >= y - 0.5 && p.1 <= y + bh + 0.5) {
            return;
        }
        let (name, snippet) = if span.is_detached() { (None, None) } else { callee_of(self.world, span) };
        self.chain.push(Hit {
            kind: kind.into(),
            name,
            x,
            y,
            w: bw,
            h: bh,
            loc: if span.is_detached() { None } else { span_loc(self.world, span) },
            snippet,
            detail,
        });
    }

    /// returns true if the click is inside this frame
    fn frame(&mut self, frame: &Frame, ts: Transform, depth: usize) -> bool {
        let (x, y, w, h) = bbox(ts, frame.width(), frame.height());
        let p = (self.click.x.to_pt(), self.click.y.to_pt());
        let inside = p.0 >= x && p.0 <= x + w && p.1 >= y && p.1 <= y + h;
        let before = self.chain.len();
        // frames can overflow; still descend
        for (pos, item) in frame.items() {
            let ts = ts.pre_concat(Transform::translate(pos.x, pos.y));
            match item {
                FrameItem::Group(g) => {
                    let ts = ts.pre_concat(g.transform);
                    let start = self.chain.len();
                    let hit = self.frame(&g.frame, ts, depth + 1);
                    if hit || self.chain.len() > start {
                        // the group itself: describe it by its background shape when present
                        let (gx, gy, gw, gh) = bbox(ts, g.frame.width(), g.frame.height());
                        let bg = g.frame.items().find_map(|(_, it)| match it {
                            FrameItem::Shape(s, span) if !span.is_detached() => {
                                let sz = shape_size(s);
                                ((sz.x - g.frame.width()).abs() < Abs::pt(1.0) && (sz.y - g.frame.height()).abs() < Abs::pt(1.0))
                                    .then_some(*span)
                            }
                            _ => None,
                        });
                        let (name, snippet) = bg.map(|s| callee_of(self.world, s)).unwrap_or((None, None));
                        let label = g.label.map(|l| format!("<{}>", l.resolve()));
                        let content = content_box(&g.frame, bg.is_some());
                        self.chain.insert(
                            start,
                            Hit {
                                kind: if bg.is_some() { "block".into() } else { "frame".into() },
                                name,
                                x: gx,
                                y: gy,
                                w: gw,
                                h: gh,
                                loc: bg.and_then(|s| span_loc(self.world, s)),
                                snippet,
                                detail: match (label, content) {
                                    (l, Some(c)) => Some(format!(
                                        "{}content-offset {:.2} {:.2} {:.2} {:.2}",
                                        l.map(|l| l + " ").unwrap_or_default(),
                                        c.0, c.1, c.2, c.3
                                    )),
                                    (Some(l), None) => Some(l),
                                    _ => None,
                                },
                            },
                        );
                    }
                }
                FrameItem::Text(t) => {
                    let m = t.font.metrics();
                    let asc = m.ascender.at(t.size);
                    let desc = -m.descender.at(t.size);
                    let ts = ts.pre_concat(Transform::translate(Abs::zero(), -asc));
                    let span = t.glyphs.first().map(|g| g.span.0).unwrap_or(Span::detached());
                    let text: String = t.text.chars().take(60).collect();
                    let info = format!("{} {:.1}pt · {}", t.font.info().family, t.size.to_pt(), text);
                    self.leaf("text", span, ts, t.width(), asc + desc, Some(info));
                }
                FrameItem::Shape(s, span) => {
                    let r = s.bbox(false);
                    let ts = ts.pre_concat(Transform::translate(r.min.x, r.min.y));
                    let sz = shape_size(s);
                    let mut info = vec![];
                    if let Some(f) = &s.fill {
                        info.push(format!("fill {}", paint_repr(f)));
                    }
                    if let Some(st) = &s.stroke {
                        info.push(format!("stroke {:.2}pt {}", st.thickness.to_pt(), paint_repr(&st.paint)));
                    }
                    self.leaf("shape", *span, ts, sz.x, sz.y, Some(info.join(", ")));
                }
                FrameItem::Image(_, size, span) => self.leaf("image", *span, ts, size.x, size.y, None),
                FrameItem::Link(..) | FrameItem::Tag(_) => {}
            }
        }
        let _ = depth;
        inside || self.chain.len() > before
    }
}

/// Find the caret position for byte offset `off` inside the syntax node `span`.
/// `best` keeps the glyph with the largest span offset <= off.
fn find_caret(frame: &Frame, span: Span, off: usize, ts: Transform, best: &mut Option<(usize, Point, Abs)>) {
    for (pos, item) in frame.items() {
        match item {
            FrameItem::Group(g) => {
                let ts = ts.pre_concat(Transform::translate(pos.x, pos.y)).pre_concat(g.transform);
                find_caret(&g.frame, span, off, ts, best);
            }
            FrameItem::Text(t) => {
                let mut x = Abs::zero();
                for g in t.glyphs.iter() {
                    let adv = g.x_advance.at(t.size);
                    if g.span.0 == span {
                        let start = g.span.1 as usize;
                        let len = g.range().len().max(1);
                        if start <= off && best.as_ref().is_none_or(|(b, ..)| start >= *b) {
                            // caret after the glyph when the cursor is at/after its end
                            let cx = if off >= start + len { x + adv } else { x };
                            let p = Point::new(pos.x + cx + g.x_offset.at(t.size), pos.y).transform(ts);
                            *best = Some((start, p, t.size));
                        }
                    }
                    x += adv;
                }
            }
            _ => {}
        }
    }
}

fn shape_size(s: &typst::visualize::Shape) -> Size {
    let r = s.bbox(false);
    Size::new(r.max.x - r.min.x, r.max.y - r.min.y)
}

fn paint_repr(p: &typst::visualize::Paint) -> String {
    match p {
        typst::visualize::Paint::Solid(c) => c.to_hex().to_string(),
        typst::visualize::Paint::Gradient(_) => "gradient".into(),
        typst::visualize::Paint::Tiling(_) => "tiling".into(),
    }
}

/// extent of a frame's painted content (excluding a full-size background shape),
/// as offsets (top, right, bottom, left) from the frame's edges
fn content_box(frame: &Frame, skip_bg: bool) -> Option<(f64, f64, f64, f64)> {
    let mut lo = (f64::MAX, f64::MAX);
    let mut hi = (f64::MIN, f64::MIN);
    let mut skipped = !skip_bg;
    for (pos, item) in frame.items() {
        let (w, h, dy) = match item {
            FrameItem::Group(g) => {
                let (x, y, w, h) = bbox(Transform::translate(pos.x, pos.y).pre_concat(g.transform), g.frame.width(), g.frame.height());
                lo = (lo.0.min(x), lo.1.min(y));
                hi = (hi.0.max(x + w), hi.1.max(y + h));
                continue;
            }
            FrameItem::Text(t) => {
                let m = t.font.metrics();
                (t.width().to_pt(), (m.ascender.at(t.size) - m.descender.at(t.size)).to_pt(), -m.ascender.at(t.size).to_pt())
            }
            FrameItem::Shape(s, _) => {
                let sz = shape_size(s);
                let full = (sz.x - frame.width()).abs() < Abs::pt(1.0) && (sz.y - frame.height()).abs() < Abs::pt(1.0);
                if skip_bg && full {
                    skipped = true;
                    continue;
                }
                (sz.x.to_pt(), sz.y.to_pt(), 0.0)
            }
            FrameItem::Image(_, sz, _) => (sz.x.to_pt(), sz.y.to_pt(), 0.0),
            _ => continue,
        };
        let (x, y) = (pos.x.to_pt(), pos.y.to_pt() + dy);
        lo = (lo.0.min(x), lo.1.min(y));
        hi = (hi.0.max(x + w), hi.1.max(y + h));
    }
    if lo.0 == f64::MAX {
        return None;
    }
    let (fw, fh) = (frame.width().to_pt(), frame.height().to_pt());
    Some((lo.1, fw - hi.0, fh - hi.1, lo.0))
}

// ---------------------------------------------------------------------------
// public API

#[wasm_bindgen]
pub struct Compiler {
    world: TWorld,
    doc: Option<PagedDocument>,
    /// Typst's default fonts, loaded from static assets (kept out of the binary).
    base_fonts: Vec<Font>,
    user_fonts: Vec<Font>,
}

#[wasm_bindgen]
impl Compiler {
    /// `fetch_package(namespace, name, version) -> Uint8Array | null` (synchronous)
    #[wasm_bindgen(constructor)]
    pub fn new(fetch_package: Option<js_sys::Function>) -> Compiler {
        let mut c = Compiler {
            world: TWorld {
                library: LazyHash::new(Library::builder().build()),
                book: LazyHash::new(FontBook::new()),
                fonts: vec![],
                main: None,
                files: Mutex::new(HashMap::new()),
                packages: Mutex::new(HashMap::new()),
                fetcher: fetch_package.map(PackageFetcher),
            },
            doc: None,
            base_fonts: vec![],
            user_fonts: vec![],
        };
        c.rebuild_fonts();
        c
    }

    fn rebuild_fonts(&mut self) {
        let mut fonts: Vec<Font> = self.user_fonts.clone();
        fonts.extend(self.base_fonts.iter().cloned());
        self.world.book = LazyHash::new(FontBook::from_fonts(&fonts));
        self.world.fonts = fonts;
    }

    /// Add one of the default fonts (survives `clear_fonts`). Returns the number of faces added.
    pub fn add_base_font(&mut self, data: Vec<u8>) -> usize {
        let faces: Vec<Font> = Font::iter(Bytes::new(data)).collect();
        let n = faces.len();
        self.base_fonts.extend(faces);
        self.rebuild_fonts();
        n
    }

    /// Add font data (ttf/otf/ttc). Returns the number of faces added.
    pub fn add_font(&mut self, data: Vec<u8>) -> usize {
        let faces: Vec<Font> = Font::iter(Bytes::new(data)).collect();
        let n = faces.len();
        self.user_fonts.extend(faces);
        self.rebuild_fonts();
        n
    }

    pub fn clear_fonts(&mut self) {
        self.user_fonts.clear();
        self.rebuild_fonts();
    }

    pub fn font_families(&self) -> Vec<String> {
        let mut v: Vec<String> = self.world.book.families().map(|(n, _)| n.to_string()).collect();
        v.dedup();
        v
    }

    /// Map a project file ("/dir/file.typ").
    pub fn map_file(&mut self, path: &str, data: Vec<u8>) {
        let Some(id) = project_id(path) else { return };
        let mut files = self.world.files.lock().unwrap();
        let slot = files.entry(id).or_insert(FileSlot { bytes: Bytes::new(Vec::<u8>::new()), source: None });
        // incremental reparse for sources we already know
        if let (Some(src), Ok(text)) = (&mut slot.source, std::str::from_utf8(&data)) {
            src.replace(text.trim_start_matches('\u{feff}'));
        } else {
            slot.source = None;
        }
        slot.bytes = Bytes::new(data);
    }

    pub fn unmap_file(&mut self, path: &str) {
        if let Some(id) = project_id(path) {
            self.world.files.lock().unwrap().remove(&id);
        }
    }

    pub fn reset_files(&mut self) {
        self.world.files.lock().unwrap().retain(|id, _| id.get().package().is_some());
        self.doc = None;
    }

    /// Compile `main`. Returns JSON: { ok, diagnostics, pages: [{w,h}], meta }
    /// `meta` holds the values of `metadata` elements labelled `meta_label`.
    pub fn compile(&mut self, main: &str, meta_label: Option<String>) -> String {
        #[derive(Serialize)]
        struct Out {
            ok: bool,
            diagnostics: Vec<Diag>,
            pages: Vec<(f64, f64)>,
            meta: Vec<serde_json::Value>,
        }
        let Some(id) = project_id(main) else {
            return to_js(&Out { ok: false, diagnostics: vec![], pages: vec![], meta: vec![] });
        };
        self.world.main = Some(id);
        let warned = typst::compile::<PagedDocument>(&self.world);
        let mut diagnostics: Vec<Diag> = warned.warnings.iter().map(|d| diag(&self.world, d)).collect();
        match warned.output {
            Ok(doc) => {
                let pages = doc.pages().iter().map(|p| (p.frame.width().to_pt(), p.frame.height().to_pt())).collect();
                let mut meta = vec![];
                if let Some(label) = meta_label.and_then(|l| Label::new(typst::utils::PicoStr::intern(&l))) {
                    for c in doc.introspector().query(&Selector::Label(label)).iter() {
                        if let Ok(v) = c.get_by_name("value") {
                            meta.push(serde_json::to_value(&v).unwrap_or(serde_json::Value::Null));
                        }
                    }
                }
                self.doc = Some(doc);
                to_js(&Out { ok: true, diagnostics, pages, meta })
            }
            Err(errors) => {
                diagnostics.splice(0..0, errors.iter().map(|d| diag(&self.world, d)));
                to_js(&Out { ok: false, diagnostics, pages: vec![], meta: vec![] })
            }
        }
    }

    /// Age the memoization cache, dropping results that went unused for `max_age`
    /// compilations (0 clears it). Without this the cache grows with every edit, which
    /// leaks memory and makes each lookup, and so each compilation, slower.
    pub fn evict(&self, max_age: usize) {
        comemo::evict(max_age);
    }

    /// Make sure that `bytes` of contiguous memory are free. The allocator grows the WASM
    /// memory in tiny steps, each of which is slow: a compilation that has to grow it that
    /// way takes several times longer than one that finds the memory ready.
    pub fn reserve(&self, bytes: usize) {
        let mut block: Vec<u8> = Vec::new();
        // failing is fine: the memory limit may be close
        let _ = block.try_reserve_exact(bytes);
        std::hint::black_box(&mut block);
    }

    pub fn page_count(&self) -> usize {
        self.doc.as_ref().map(|d| d.pages().len()).unwrap_or(0)
    }

    /// SVG of one page (0-based) of the last successful compilation.
    pub fn svg(&self, page: usize) -> Option<String> {
        let doc = self.doc.as_ref()?;
        let p = doc.pages().get(page)?;
        Some(typst_svg::svg(p, &typst_svg::SvgOptions::default()))
    }

    /// Hash of a page's frame, to skip re-rendering unchanged pages.
    pub fn page_hash(&self, page: usize) -> Option<String> {
        let doc = self.doc.as_ref()?;
        let p = doc.pages().get(page)?;
        Some(format!("{:x}", typst::utils::hash128(p)))
    }

    pub fn pdf(&self) -> Result<Vec<u8>, String> {
        let doc = self.doc.as_ref().ok_or("no document")?;
        typst_pdf::pdf(doc, &typst_pdf::PdfOptions::default())
            .map_err(|e| e.iter().map(|d| d.message.to_string()).collect::<Vec<_>>().join("; "))
    }

    /// Click at (x, y) pt on page (0-based) -> JSON jump target or null.
    pub fn jump_from_click(&self, page: usize, x: f64, y: f64) -> String {
        let Some(doc) = &self.doc else { return "null".into() };
        let Some(p) = doc.pages().get(page) else { return "null".into() };
        let point = Point::new(Abs::pt(x), Abs::pt(y));
        let jump = typst_ide::jump_from_click_in_frame(&self.world, doc, &p.frame, point);
        #[derive(Serialize)]
        #[serde(tag = "kind", rename_all = "lowercase")]
        enum J {
            File { path: String, package: Option<String>, line: usize, col: usize },
            Url { url: String },
            Position { page: usize, x: f64, y: f64 },
        }
        let out = match jump {
            Some(typst_ide::Jump::File(id, byte)) => {
                let Ok(src) = self.world.source(id) else { return "null".into() };
                let (line, col) = utf16_line_col(&src, byte);
                let (package, path) = id_path(id);
                Some(J::File { path, package, line, col })
            }
            Some(typst_ide::Jump::Url(u)) => Some(J::Url { url: u.to_string() }),
            Some(typst_ide::Jump::Position(pos)) => Some(J::Position {
                page: pos.page.get() - 1,
                x: pos.point.x.to_pt(),
                y: pos.point.y.to_pt(),
            }),
            None => None,
        };
        to_js(&out)
    }

    /// Cursor (UTF-16 offset) in `path` -> JSON [[page, x, y, height]] caret positions in the
    /// document. Glyph-precise: uses each glyph's span offset, not just the text node start.
    pub fn jump_from_cursor(&self, path: &str, utf16: usize) -> String {
        let Some(doc) = &self.doc else { return "[]".into() };
        let Some(id) = project_id(path) else { return "[]".into() };
        let Ok(src) = self.world.source(id) else { return "[]".into() };
        let Some(byte) = src.lines().utf16_to_byte(utf16) else { return "[]".into() };
        let is_text = |n: &LinkedNode| matches!(n.kind(), SyntaxKind::Text | SyntaxKind::MathText);
        let root = LinkedNode::new(src.root());
        let node = root
            .leaf_at(byte, Side::Before)
            .filter(is_text)
            .or_else(|| root.leaf_at(byte, Side::After).filter(is_text));
        let mut out: Vec<(usize, f64, f64, f64)> = vec![];
        if let Some(node) = node {
            let span = node.span();
            let off = byte.saturating_sub(node.offset());
            for (i, page) in doc.pages().iter().enumerate() {
                let mut best: Option<(usize, Point, Abs)> = None;
                find_caret(&page.frame, span, off, Transform::identity(), &mut best);
                if let Some((_, p, h)) = best {
                    out.push((i, p.x.to_pt(), p.y.to_pt(), h.to_pt()));
                }
            }
        }
        if out.is_empty() {
            out = typst_ide::jump_from_cursor(doc, &src, byte)
                .into_iter()
                .map(|p| (p.page.get() - 1, p.point.x.to_pt(), p.point.y.to_pt(), 10.0))
                .collect();
        }
        to_js(&out)
    }

    /// IDE autocompletion. Returns JSON { from (utf16), items: [{label, apply, detail, kind}] } or null.
    pub fn autocomplete(&self, path: &str, utf16: usize, explicit: bool) -> String {
        let Some(id) = project_id(path) else { return "null".into() };
        let Ok(src) = self.world.source(id) else { return "null".into() };
        let Some(byte) = src.lines().utf16_to_byte(utf16) else { return "null".into() };
        let Some((from, items)) = typst_ide::autocomplete(&self.world, self.doc.as_ref(), &src, byte, explicit) else {
            return "null".into();
        };
        #[derive(Serialize)]
        struct Item {
            label: String,
            apply: Option<String>,
            detail: Option<String>,
            kind: String,
        }
        #[derive(Serialize)]
        struct Out {
            from: usize,
            items: Vec<Item>,
        }
        let items = items
            .into_iter()
            .map(|c| Item {
                label: c.label.to_string(),
                apply: c.apply.map(|a| a.to_string()),
                detail: c.detail.map(|d| d.to_string()),
                kind: match &c.kind {
                    typst_ide::CompletionKind::Syntax => "syntax".into(),
                    typst_ide::CompletionKind::Func => "func".into(),
                    typst_ide::CompletionKind::Type => "type".into(),
                    typst_ide::CompletionKind::Param => "param".into(),
                    typst_ide::CompletionKind::Constant => "constant".into(),
                    typst_ide::CompletionKind::Path => "path".into(),
                    typst_ide::CompletionKind::Package => "package".into(),
                    typst_ide::CompletionKind::Label => "label".into(),
                    typst_ide::CompletionKind::Font => "font".into(),
                    typst_ide::CompletionKind::Symbol(s) => format!("symbol:{s}"),
                    #[allow(unreachable_patterns)]
                    _ => "other".into(),
                },
            })
            .collect();
        to_js(&Out { from: src.lines().byte_to_utf16(from).unwrap_or(0), items })
    }

    /// Hover tooltip (plain text) at a UTF-16 offset.
    pub fn tooltip(&self, path: &str, utf16: usize) -> Option<String> {
        let id = project_id(path)?;
        let src = self.world.source(id).ok()?;
        let byte = src.lines().utf16_to_byte(utf16)?;
        match typst_ide::tooltip(&self.world, self.doc.as_ref(), &src, byte, Side::After)? {
            typst_ide::Tooltip::Text(t) => Some(t.to_string()),
            typst_ide::Tooltip::Code(c) => Some(c.to_string()),
        }
    }

    /// Layout inspector: everything under (x, y) on `page`, outermost first. JSON array.
    pub fn inspect(&self, page: usize, x: f64, y: f64) -> String {
        let Some(doc) = &self.doc else { return "[]".into() };
        let Some(p) = doc.pages().get(page) else { return "[]".into() };
        let mut ins = Inspector { world: &self.world, click: Point::new(Abs::pt(x), Abs::pt(y)), chain: vec![] };
        ins.frame(&p.frame, Transform::identity(), 0);
        to_js(&ins.chain)
    }
}

#[allow(dead_code)]
fn unused(_: Value) {}
