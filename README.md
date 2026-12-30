# Galley

A local-first proofing desk for Typst documents. It opens a folder on your disk through the Chrome **File System Access API**, watches it for changes (**FileSystemObserver**, with polling as a fallback), and compiles in the browser with its own WebAssembly build of **Typst 0.15** (`typst-wasm/`).

Stack: Vite, Svelte 5, TypeScript, Tailwind v4, shadcn-svelte, CodeMirror 6, `codemirror-lang-typst` (Lezer port of Typst's parser), and a Rust crate on the official `typst`, `typst-ide`, `typst-svg` and `typst-pdf` 0.15 crates.

```sh
pnpm install
pnpm dev      # http://localhost:5173 (Chrome or Edge)
pnpm build
```

## Features
- **Folder projects**: *Open folder* (Ctrl+O). Recent folders are remembered in IndexedDB and reopened automatically while the browser still grants access. Edits autosave to disk; Ctrl+S saves straight away.
- **Live sync**: files changed by other programs reload in the editor and preview. If a file has unsaved edits, you get a "changed on disk" prompt instead.
- **Compiler** in a Web Worker. Every project file is mapped into Typst's virtual FS. `@preview/...` packages are fetched from packages.typst.org. Typst's default fonts come from the CDN; `.ttf`/`.otf` files in the folder are loaded as well.
- **Editor**: syntax highlighting from Typst's real grammar, completions and hover tooltips from `typst-ide`, a formatting toolbar, and inline diagnostics.
- **Preview ↔ source**: clicking a glyph in the preview puts the cursor on that exact character in the source (`typst_ide::jump_from_click`), with a ripple in both panes. Moving the editor cursor shows a blinking caret at the matching glyph in the preview and scrolls it into view.
- **Preview**: a separate SVG for each page (only pages near the viewport are rendered), zoom (Ctrl+wheel), fit width or page, and export to PDF or SVG (download it, or write the PDF into the folder).
- **Sample project**, stored in the browser's private storage (OPFS), so you can try it without picking a folder.

## Layout devtools (preview toolbar)
| Tool | What it does |
|---|---|
| Margins | Adds a small prelude to the start of the main file. Through `page.foreground`, it reports each page's size, resolved margins and columns with `metadata`, which is read back with `query`. The margins are drawn in orange, the content box in blue, and column gutters in green, with values in pt and mm. |
| Outlines | Injects show-set rules that outline every `block`, `box` and grid/table cell. Stroke doesn't change layout. |
| Inspect | Hover over a frame, text run, shape or image to see its box and size. Click to pin it. Alt picks the parent, and Alt+↑/↓ walks the tree. For a frame with a background or stroke, the panel estimates the inset from where its content sits. |
| Grid | Draws a measurement grid; the step is set in Settings. |

The prelude goes on the *first line* of the main file, so line numbers don't change; diagnostic columns on line 1 are adjusted to match. The prelude is only used when *Margins* or *Outlines* is on. PDF export never includes it.

## Staying responsive in long documents
- **Parsing** (`src/lib/editor/incremental-parser.ts`): the document is split at top-level paragraph breaks. An edit re-parses only the text around it, and long parses yield to the UI.
- **Edits** go to the compiler in batches, right before a compile or query that needs them. Compiles start after a short pause in typing, and regularly during continuous typing; both intervals adapt to how long the document takes.
- **Compiler memory**: after each compile the worker drops cached results that the compile didn't use (`evict`) and reserves memory for the next one in a single step (`reserve`). Without the first, every edit makes the next compile slower; without the second, growing the WASM memory dominates compile time.
- **Preview**: the worker renders just the pages on screen and a few around them. Pages are shown as images, so their glyphs aren't part of the app's DOM.

## Tests
```sh
pnpm test:unit      # parser and buffers
pnpm test:browser   # the real app in headless Chrome or Edge (set BROWSER_PATH if it is not found)
pnpm test           # both
```

## Layout
- `src/lib/typst/`: the compiler worker, its RPC client, the SVG renderer, and the devtools prelude
- `src/lib/fs/project.ts`: folder access, scanning, writes and watching
- `src/lib/state/app.svelte.ts`: app state (buffers, autosave, compile scheduling, external changes)
- `src/lib/editor/`: the CodeMirror Typst language and editor commands
- `src/lib/preview/pages.ts`: page splitting and inspector geometry
- `src/lib/components/app/`: the UI

Galley is an independent project and is not affiliated with or endorsed by Typst GmbH. "Typst" is a trademark of its respective owner; it's used here only to say which document format the app edits.

## Rebuilding the compiler

The generated bindings are committed under `src/lib/typst/pkg/`. To rebuild them you need Rust with the `wasm32-unknown-unknown` target and `wasm-bindgen-cli` 0.2.126:

```
pnpm build:wasm
```

## Hosting on Cloudflare Workers (static assets)

The app is fully static, so it deploys as a Worker with only static assets (`wrangler.jsonc`, no Worker script):

```
pnpm preview:worker   # build, then serve dist/ locally with wrangler
pnpm deploy           # build, then deploy (run `pnpm exec wrangler login` once first)
```

Workers static assets allow at most 25 MiB per file. To stay under it, the compiler is built size-optimised (`opt-level = "s"`, fat LTO, stripped), and Typst's default fonts are not embedded in the WASM: they're served from `public/fonts/` (licences in `public/fonts/LICENSES.txt`) and loaded by the compiler worker at startup.
