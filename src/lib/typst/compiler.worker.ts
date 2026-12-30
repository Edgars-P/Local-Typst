/// <reference lib="webworker" />
import init, { Compiler } from './pkg/typst_wasm.js';
import wasmUrl from './pkg/typst_wasm_bg.wasm?url';
import type { CompileResponse, Diagnostic, InspectHit, JumpTarget, PageGeometry, PageInfo, PageSvg, WorkerRequest, WorkerResponse } from './protocol';
import { DEVTOOLS_MODULE, DEVTOOLS_PREFIX, devtoolsModule } from './devtools-prelude';

let compiler: Compiler | null = null;
const files = new Map<string, Uint8Array>();
const enc = new TextEncoder();
const dec = new TextDecoder();

/** the main file currently mapped with the devtools prefix (if any) */
let instrumented: { main: string; outlines: boolean } | null = null;
/** drop memoized results that the last compile didn't use */
const CACHE_AGE = 1;
/** free memory to have ready before the first and before each further compile */
const BOOT_MEMORY = 128 * 1024 * 1024;
const SPARE_MEMORY = 48 * 1024 * 1024;
const SHIFT = DEVTOOLS_PREFIX.length; // ASCII → same in UTF-16 and UTF-8
/** hashes of the current document's pages */
let hashes: string[] = [];

/** synchronous package download (allowed in workers) */
function fetchPackage(namespace: string, name: string, version: string): Uint8Array | null {
	if (namespace !== 'preview') return null;
	try {
		const xhr = new XMLHttpRequest();
		xhr.open('GET', `https://packages.typst.org/preview/${name}-${version}.tar.gz`, false);
		xhr.responseType = 'arraybuffer';
		xhr.send();
		return xhr.status === 200 ? new Uint8Array(xhr.response as ArrayBuffer) : null;
	} catch {
		return null;
	}
}

function mapFile(path: string) {
	const data = files.get(path);
	if (!data || !compiler) return;
	if (instrumented && instrumented.main === path) {
		compiler.map_file(path, enc.encode(DEVTOOLS_PREFIX + dec.decode(data)));
	} else {
		compiler.map_file(path, data);
	}
}

function setInstrumentation(main: string, devtools: { enabled: boolean; outlines: boolean }) {
	const want = devtools.enabled || devtools.outlines ? { main, outlines: devtools.outlines } : null;
	if (JSON.stringify(want) === JSON.stringify(instrumented)) return;
	const prev = instrumented;
	instrumented = want;
	if (prev) mapFile(prev.main);
	if (want) {
		compiler!.map_file(DEVTOOLS_MODULE, enc.encode(devtoolsModule(want.outlines)));
		mapFile(want.main);
	}
}

const shiftOf = (path: string) => (instrumented && instrumented.main === path ? SHIFT : 0);

function fixLineCol<T extends { path: string; line: number; col: number; package?: string | null }>(l: T): T {
	if (!l.package && l.line === 0) l.col = Math.max(0, l.col - shiftOf(l.path));
	return l;
}

function fixDiag(d: Diagnostic): Diagnostic {
	const s = shiftOf(d.path);
	if (!s || d.package) return d;
	const m = /^(\d+):(\d+)-(\d+):(\d+)$/.exec(d.range);
	if (!m) return d;
	let [sl, sc, el, ec] = m.slice(1).map(Number);
	if (sl === 0) sc = Math.max(0, sc - s);
	if (el === 0) ec = Math.max(0, ec - s);
	return { ...d, range: `${sl}:${sc}-${el}:${ec}` };
}

/**
 * typst-svg writes link targets without escaping `&` and `<` (only quotes), but pages are
 * loaded as standalone images, which have to be well-formed XML.
 */
const fixLinks = (svg: string) =>
	svg.replace(/href="(?!#|data:)([^"]*)"/g, (_, url: string) => {
		const clean = url.replace(/[\x00-\x1f]/g, '').replace(/&(?!quot;)/g, '&amp;').replace(/</g, '&lt;');
		return `href="${clean}"`;
	});

function renderPages(pages: number[]): PageSvg[] {
	const out: PageSvg[] = [];
	for (const page of pages) {
		const hash = hashes[page];
		if (hash !== undefined) out.push({ page, hash, svg: fixLinks(compiler!.svg(page) ?? '') });
	}
	return out;
}

function readHashes(count: number) {
	hashes = Array.from({ length: count }, (_, i) => compiler!.page_hash(i) ?? '');
}

function compile(main: string, devtools: { enabled: boolean; outlines: boolean }, want: [number, string | null][]): CompileResponse {
	const c = compiler!;
	const t0 = performance.now();
	setInstrumentation(main, devtools);
	const out = JSON.parse(c.compile(main, devtools.enabled ? '__typst_local_page' : undefined)) as {
		ok: boolean;
		diagnostics: Diagnostic[];
		pages: [number, number][];
		meta: PageGeometry[];
	};
	const diagnostics = out.diagnostics.map(fixDiag);
	if (!out.ok) return { ok: false, diagnostics, pages: [], svgs: [], geometry: [], ms: performance.now() - t0 };
	readHashes(out.pages.length);
	const pages: PageInfo[] = out.pages.map(([width, height], i) => ({ width, height, hash: hashes[i] }));
	// only the pages on screen; the client asks for others when they scroll into view
	const svgs = renderPages(want.filter(([i, hash]) => hashes[i] !== hash).map(([i]) => i));
	return { ok: true, diagnostics, pages, svgs, geometry: out.meta ?? [], ms: performance.now() - t0 };
}

function handle(req: WorkerRequest): unknown {
	if (req.kind === 'init') return null;
	const c = compiler!;
	switch (req.kind) {
		case 'files':
			if (req.reset) {
				files.clear();
				c.reset_files();
				hashes = [];
				if (instrumented) c.map_file(DEVTOOLS_MODULE, enc.encode(devtoolsModule(instrumented.outlines)));
			}
			for (const p of req.removed) {
				files.delete(p);
				c.unmap_file(p);
			}
			for (const [p, d] of req.files) {
				files.set(p, d);
				mapFile(p);
			}
			return true;
		case 'compile':
			return compile(req.main, req.devtools, req.want);
		case 'svg':
			return renderPages(req.pages);
		case 'pdf': {
			// export without instrumentation
			const prev = instrumented;
			setInstrumentation(req.main, { enabled: false, outlines: false });
			const r = JSON.parse(c.compile(req.main, undefined)) as { ok: boolean; diagnostics: Diagnostic[]; pages: unknown[] };
			if (prev) setInstrumentation(prev.main, { enabled: true, outlines: prev.outlines });
			if (!r.ok) throw new Error(r.diagnostics.find((d) => d.severity === 'error')?.message ?? 'compilation failed');
			readHashes(r.pages.length);
			return c.pdf();
		}
		case 'jump': {
			const j = JSON.parse(c.jump_from_click(req.page, req.x, req.y)) as JumpTarget | null;
			if (j?.kind === 'file') fixLineCol(j);
			return j;
		}
		case 'cursor':
			return JSON.parse(c.jump_from_cursor(req.path, req.offset + shiftOf(req.path))) as [number, number, number, number][];
		case 'complete': {
			const s = shiftOf(req.path);
			const r = JSON.parse(c.autocomplete(req.path, req.offset + s, req.explicit));
			if (r) r.from -= s;
			return r;
		}
		case 'tooltip':
			return c.tooltip(req.path, req.offset + shiftOf(req.path)) ?? null;
		case 'inspect': {
			const hits = JSON.parse(c.inspect(req.page, req.x, req.y)) as InspectHit[];
			for (const h of hits) if (h.loc) fixLineCol(h.loc);
			return hits;
		}
	}
}

// Typst's default fonts are served as static files (public/fonts) instead of being
// embedded in the WASM, which keeps the binary under hosting per-file size limits.
const BASE_FONTS = [
	'LibertinusSerif-Regular.otf', 'LibertinusSerif-Bold.otf', 'LibertinusSerif-Italic.otf',
	'LibertinusSerif-BoldItalic.otf', 'LibertinusSerif-Semibold.otf', 'LibertinusSerif-SemiboldItalic.otf',
	'NewCMMath-Bold.otf', 'NewCMMath-Book.otf', 'NewCMMath-Regular.otf',
	'NewCM10-Regular.otf', 'NewCM10-Bold.otf', 'NewCM10-Italic.otf', 'NewCM10-BoldItalic.otf',
	'DejaVuSansMono-Bold.ttf', 'DejaVuSansMono-BoldOblique.ttf', 'DejaVuSansMono-Oblique.ttf', 'DejaVuSansMono.ttf',
];
let baseFonts: Promise<(Uint8Array | null)[]> | null = null;
function loadBaseFonts() {
	baseFonts ??= Promise.all(
		BASE_FONTS.map((f) =>
			fetch(new URL(`${import.meta.env.BASE_URL}fonts/${f}`, self.location.origin))
				.then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${r.status} ${f}`))))
				.then((b) => new Uint8Array(b))
				.catch((e) => {
					console.warn('default font failed to load', e);
					return null;
				}),
		),
	);
	return baseFonts;
}

async function boot(fonts: Uint8Array[]) {
	const [, base] = await Promise.all([init({ module_or_path: wasmUrl }), loadBaseFonts()]);
	compiler = new Compiler(fetchPackage);
	compiler.reserve(BOOT_MEMORY);
	for (const f of base) if (f) compiler.add_base_font(f);
	for (const f of fonts) {
		try {
			compiler.add_font(f);
		} catch (e) {
			console.warn('font failed', e);
		}
	}
	for (const p of files.keys()) mapFile(p);
}

/** queries where only the latest answer matters */
const LATEST_ONLY = new Set<WorkerRequest['kind']>(['cursor', 'complete', 'tooltip']);

const queue: WorkerRequest[] = [];
let running = false;

/** let messages that arrived during a (synchronous) compile reach the queue */
const channel = new MessageChannel();
let resume: (() => void) | null = null;
channel.port1.onmessage = () => resume?.();
const drainMessages = () =>
	new Promise<void>((resolve) => {
		resume = resolve;
		channel.port2.postMessage(null);
	});

async function run() {
	running = true;
	for (let req = queue.shift(); req; req = queue.shift()) {
		let msg: WorkerResponse;
		try {
			if (req.kind === 'init') await boot(req.fonts);
			const { kind } = req;
			const superseded = LATEST_ONLY.has(kind) && queue.some((r) => r.kind === kind);
			msg = { id: req.id, ok: true, result: superseded ? null : handle(req) };
		} catch (e) {
			// after a wasm trap (panic, stack overflow, out of memory) the instance is broken
			const fatal = e instanceof WebAssembly.RuntimeError || e instanceof RangeError;
			msg = { id: req.id, ok: false, error: String((e as Error)?.message ?? e), fatal };
		}
		const r = (msg as { result?: unknown }).result;
		(self as unknown as Worker).postMessage(msg, r instanceof Uint8Array ? [r.buffer] : []);
		if (msg.ok && (req.kind === 'compile' || req.kind === 'pdf')) {
			// after replying, so that it doesn't delay the preview
			try {
				compiler!.evict(CACHE_AGE);
				compiler!.reserve(SPARE_MEMORY);
			} catch (e) {
				console.error('cache cleanup failed', e); // the next request reports the broken instance
			}
		}
		await drainMessages();
	}
	running = false;
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
	queue.push(ev.data);
	if (!running) void run();
};
