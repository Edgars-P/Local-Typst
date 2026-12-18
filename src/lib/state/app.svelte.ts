import { toast } from 'svelte-sonner';
import { CompilerClient } from '$lib/typst/client';
import type { Diagnostic, PageGeometry, JumpTarget, InspectHit } from '$lib/typst/protocol';
import { setExternalCompletion } from '$lib/editor/typst-lang';
import { snippet } from '@codemirror/autocomplete';
import {
	Project,
	basename,
	ensurePermission,
	isFont,
	isText,
	rememberRecent,
	type ChangeSet,
	type TreeNode,
} from '$lib/fs/project';

const MAX_FILE_BYTES = 25 * 1024 * 1024;
const enc = new TextEncoder();

export type SidePanel = 'files' | 'search' | 'outline' | 'problems' | null;

export interface EditorApi {
	/** replace the full text of an open document (external change) */
	replaceDoc(path: string, text: string): void;
	/** forget cached editor state for a path */
	dropDoc(path: string): void;
	reveal(path: string, line: number, col: number, endLine?: number, endCol?: number): void;
	focus(): void;
	run(cmd: string): void;
}

function persisted<T>(key: string, fallback: T): T {
	try {
		const v = localStorage.getItem('typst-local:' + key);
		return v ? { ...fallback, ...JSON.parse(v) } : fallback;
	} catch {
		return fallback;
	}
}

export interface Settings {
	dark: boolean;
	autosave: boolean;
	autosaveDelay: number;
	compileDelay: number;
	fontSize: number;
	lineWrap: boolean;
	showFiles: boolean;
	showPreview: boolean;
	zoom: number; // 1 = 100%
	fit: 'width' | 'page' | null;
}

export interface DevtoolsState {
	enabled: boolean; // layout overlay (page margins etc.)
	outlines: boolean; // block/box outlines injected into typst
	inspect: boolean; // hover inspector
	grid: boolean;
	gridStep: number; // pt
}

class AppState {
	project = $state<Project | null>(null);
	tree = $state<TreeNode | null>(null);
	activePath = $state<string | null>(null);
	mainPath = $state<string | null>(null);
	openTabs = $state<string[]>([]);
	dirty = $state<Set<string>>(new Set());
	conflicts = $state<Set<string>>(new Set());
	diagnostics = $state<Diagnostic[]>([]);
	/** rendered pages of the last successful compile */
	docPages = $state<{ width: number; height: number; hash: string; svg: string }[]>([]);
	/** page geometry from the devtools instrumentation */
	geometry = $state<PageGeometry[]>([]);
	/** positions in the preview matching the editor cursor */
	cursorMarks = $state<{ page: number; x: number; y: number; h: number; seq: number; ripple: boolean; scroll: boolean }[]>([]);
	/** set when the cursor was moved by a click in the preview: no echo ripple/scroll back */
	private jumpOffset: number | null = null;
	private lastRipple = '';
	compiling = $state(false);
	compileMs = $state<number | null>(null);
	compilerReady = $state(false);
	compilerError = $state<string | null>(null);
	sidePanel = $state<SidePanel>('files');
	watchMode = $state<'observer' | 'polling' | 'off'>('off');
	loading = $state(false);
	cursor = $state({ line: 1, col: 1, offset: 0, typed: false, range: false });

	settings = $state<Settings>(
		persisted('settings', {
			dark: false,
			autosave: true,
			autosaveDelay: 600,
			compileDelay: 120,
			fontSize: 13,
			lineWrap: true,
			showFiles: true,
			showPreview: true,
			zoom: 1,
			fit: 'width',
		}),
	);
	devtools = $state<DevtoolsState>(persisted('devtools', { enabled: false, outlines: false, inspect: false, grid: false, gridStep: 14.17 }));

	/** text buffers for text files that have been opened */
	buffers = new Map<string, string>();
	editor: EditorApi | null = null;

	private client: CompilerClient | null = null;
	private fontSig = '';
	private compileTimer: ReturnType<typeof setTimeout> | null = null;
	private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private compileSeq = 0;
	private compileRunning = false;
	private compileQueued = false;

	constructor() {
		$effect.root(() => {
			$effect(() => {
				localStorage.setItem('typst-local:settings', JSON.stringify(this.settings));
				document.documentElement.classList.toggle('dark', this.settings.dark);
			});
			$effect(() => {
				localStorage.setItem('typst-local:devtools', JSON.stringify(this.devtools));
			});
			// recompile when instrumentation changes
			$effect(() => {
				void this.devtools.enabled;
				void this.devtools.outlines;
				this.scheduleCompile(0);
			});
		});
		setExternalCompletion(async (ctx) => {
			const path = this.activePath;
			if (!this.client || !path?.endsWith('.typ')) return null;
			const r = await this.client.complete(path, ctx.pos, ctx.explicit);
			if (!r || !r.items.length) return null;
			return {
				from: r.from,
				options: r.items.map((it) => ({
					label: it.label,
					detail: it.detail ?? undefined,
					type: it.kind.startsWith('symbol') ? 'constant' : it.kind === 'func' ? 'function' : it.kind === 'param' ? 'property' : it.kind === 'syntax' ? 'keyword' : it.kind,
					apply: it.apply ? (/\$\{/.test(it.apply) ? snippet(it.apply) : it.apply) : undefined,
				})),
				validFor: /^[\w.-]*$/,
			};
		});
		// editor cursor → preview position
		let cursorTimer: ReturnType<typeof setTimeout>;
		let markSeq = 0;
		$effect.root(() => {
			$effect(() => {
				const { offset: off, typed, range } = this.cursor;
				const path = this.activePath;
				void this.docPages;
				clearTimeout(cursorTimer);
				if (!path?.endsWith('.typ') || !this.client) return;
				cursorTimer = setTimeout(async () => {
					const pos = await this.client!.cursor(path, off).catch(() => []);
					const fromPreview = this.jumpOffset === off;
					// ripple only when the caret actually moved somewhere new by navigation:
					// not for typing, recompiles, selections, or echoes of a preview click
					const key = `${path}:${off}`;
					const ripple = !fromPreview && !typed && !range && key !== this.lastRipple;
					if (ripple || fromPreview) this.lastRipple = key;
					const seq = ++markSeq;
					this.cursorMarks = pos.map(([page, x, y, h]) => ({ page, x, y, h, seq, ripple, scroll: !fromPreview }));
				}, 250);
			});
		});
		window.addEventListener('beforeunload', (e) => {
			if (this.dirty.size) e.preventDefault();
		});
	}

	get errorCount() {
		return this.diagnostics.filter((d) => d.severity === 'error').length;
	}
	get warningCount() {
		return this.diagnostics.filter((d) => d.severity !== 'error').length;
	}

	// ---- project lifecycle ------------------------------------------------

	async openProject(project: Project, preferredMain?: string) {
		if (!(await ensurePermission(project.root))) {
			toast.error('Permission to the folder was denied');
			return;
		}
		this.closeProject();
		sessionStorage.removeItem('typst-local:closed');
		this.loading = true;
		try {
			this.project = project;
			this.tree = await project.load();
			await this.syncAllFiles();
			const typs = [...project.files.keys()].filter((p) => p.endsWith('.typ'));
			const main =
				(preferredMain && project.files.has(preferredMain) && preferredMain) ||
				(project.files.has('/main.typ') && '/main.typ') ||
				typs.find((p) => p.split('/').length === 2) ||
				typs[0] ||
				null;
			this.mainPath = main;
			if (main) await this.openFile(main);
			project.onChange = (c, tree) => this.onExternalChange(c, tree);
			project.watch();
			this.watchMode = project.watchMode;
			await rememberRecent(project.root, main ?? undefined);
			this.scheduleCompile(0);
		} catch (e) {
			console.error(e);
			toast.error('Failed to open folder: ' + (e as Error).message);
		} finally {
			this.loading = false;
		}
	}

	closeProject(userInitiated = false) {
		if (userInitiated) sessionStorage.setItem('typst-local:closed', '1');
		this.project?.unwatch();
		this.project = null;
		this.tree = null;
		this.activePath = null;
		this.mainPath = null;
		this.openTabs = [];
		this.buffers.clear();
		this.dirty = new Set();
		this.conflicts = new Set();
		this.docPages = [];
		this.geometry = [];
		this.cursorMarks = [];
		this.diagnostics = [];
		this.watchMode = 'off';
		for (const t of this.saveTimers.values()) clearTimeout(t);
		this.saveTimers.clear();
	}

	private async getClient(fonts: Uint8Array[], sig: string) {
		if (!this.client || sig !== this.fontSig) {
			this.client?.terminate();
			this.compilerReady = false;
			this.compilerError = null;
			this.client = new CompilerClient(fonts);
			this.fontSig = sig;
			try {
				await this.client.ready;
				this.compilerReady = true;
			} catch (e) {
				this.compilerError = (e as Error).message;
				throw e;
			}
			return { client: this.client, fresh: true };
		}
		return { client: this.client, fresh: false };
	}

	/** push every project file into the compiler's shadow FS */
	private async syncAllFiles() {
		const p = this.project!;
		const fontPaths = [...p.files.keys()].filter(isFont).sort();
		const fonts: Uint8Array[] = [];
		for (const f of fontPaths) fonts.push(await p.read(f));
		const sig = fontPaths.map((f) => `${f}:${p.files.get(f)!.lastModified}`).join('|');
		const { client } = await this.getClient(fonts, sig);
		const batch: [string, Uint8Array][] = [];
		for (const [path, meta] of p.files) {
			if (meta.size > MAX_FILE_BYTES || isFont(path)) continue;
			const buf = this.buffers.get(path);
			batch.push([path, buf !== undefined ? enc.encode(buf) : await p.read(path)]);
		}
		await client.setFiles(batch, [], true);
	}

	private async onExternalChange(c: ChangeSet, tree: TreeNode) {
		const p = this.project;
		if (!p) return;
		this.tree = tree;
		if ([...c.added, ...c.modified, ...c.removed].some(isFont)) {
			await this.syncAllFiles();
		} else {
			const batch: [string, Uint8Array][] = [];
			for (const path of [...c.added, ...c.modified]) {
				const meta = p.files.get(path);
				if (!meta || meta.size > MAX_FILE_BYTES) continue;
				const data = await p.read(path);
				if (this.buffers.has(path)) {
					const text = new TextDecoder().decode(data);
					if (text === this.buffers.get(path)) continue;
					if (this.dirty.has(path)) {
						this.conflicts.add(path);
						this.conflicts = new Set(this.conflicts);
						toast.warning(`${basename(path)} changed on disk`, {
							description: 'You have unsaved edits. Keep yours or reload from disk.',
							action: { label: 'Reload', onClick: () => this.reloadFromDisk(path) },
							duration: 15000,
						});
						continue;
					}
					this.buffers.set(path, text);
					this.editor?.replaceDoc(path, text);
				}
				batch.push([path, data]);
			}
			await this.client?.setFiles(batch, c.removed);
		}
		for (const path of c.removed) {
			this.buffers.delete(path);
			this.editor?.dropDoc(path);
			this.openTabs = this.openTabs.filter((t) => t !== path);
			if (this.activePath === path) this.activePath = this.openTabs[0] ?? null;
			if (this.mainPath === path) this.mainPath = null;
		}
		this.scheduleCompile(0);
	}

	async reloadFromDisk(path: string) {
		if (!this.project) return;
		const text = await this.project.readText(path);
		this.buffers.set(path, text);
		this.dirty.delete(path);
		this.dirty = new Set(this.dirty);
		this.conflicts.delete(path);
		this.conflicts = new Set(this.conflicts);
		this.editor?.replaceDoc(path, text);
		await this.client?.setFiles([[path, enc.encode(text)]]);
		this.scheduleCompile(0);
	}

	// ---- files ---------------------------------------------------------------

	async openFile(path: string) {
		if (!this.project) return;
		if (isText(path) && !this.buffers.has(path)) {
			this.buffers.set(path, await this.project.readText(path));
		}
		if (!this.openTabs.includes(path)) this.openTabs = [...this.openTabs, path];
		this.activePath = path;
	}

	closeTab(path: string) {
		const i = this.openTabs.indexOf(path);
		this.openTabs = this.openTabs.filter((t) => t !== path);
		if (this.activePath === path) this.activePath = this.openTabs[Math.min(i, this.openTabs.length - 1)] ?? null;
	}

	setMain(path: string) {
		this.mainPath = path;
		if (this.project) rememberRecent(this.project.root, path);
		this.scheduleCompile(0);
	}

	/** called by the editor on every change */
	edit(path: string, text: string) {
		this.buffers.set(path, text);
		if (!this.dirty.has(path)) {
			this.dirty.add(path);
			this.dirty = new Set(this.dirty);
		}
		this.client?.setFiles([[path, enc.encode(text)]]);
		this.scheduleCompile();
		if (this.settings.autosave && !this.conflicts.has(path)) this.scheduleSave(path);
	}

	private scheduleSave(path: string) {
		clearTimeout(this.saveTimers.get(path));
		this.saveTimers.set(
			path,
			setTimeout(() => this.save(path), this.settings.autosaveDelay),
		);
	}

	async save(path = this.activePath) {
		if (!path || !this.project) return;
		const text = this.buffers.get(path);
		if (text === undefined) return;
		clearTimeout(this.saveTimers.get(path));
		try {
			await this.project.write(path, text);
			if (this.buffers.get(path) === text) {
				this.dirty.delete(path);
				this.dirty = new Set(this.dirty);
			}
			this.conflicts.delete(path);
			this.conflicts = new Set(this.conflicts);
		} catch (e) {
			toast.error(`Could not save ${basename(path)}: ${(e as Error).message}`);
		}
	}

	async saveAll() {
		for (const p of [...this.dirty]) await this.save(p);
	}

	async createFile(path: string, content = '') {
		if (!this.project) return;
		await this.project.write(path, content);
		this.buffers.set(path, content);
		await this.client?.setFiles([[path, enc.encode(content)]]);
		this.tree = (await this.project.scan()).tree;
		await this.openFile(path);
	}

	async importFiles(dir: string, files: FileList | File[]) {
		if (!this.project) return;
		for (const f of Array.from(files)) {
			const data = new Uint8Array(await f.arrayBuffer());
			const path = `${dir === '/' ? '' : dir}/${f.name}`;
			await this.project.write(path, data);
			await this.client?.setFiles([[path, data]]);
		}
		this.tree = (await this.project.scan()).tree;
		this.scheduleCompile(0);
	}

	async createDir(path: string) {
		if (!this.project) return;
		await this.project.createDir(path);
		this.tree = (await this.project.scan()).tree;
	}

	async remove(path: string, isDir: boolean) {
		if (!this.project) return;
		await this.project.remove(path, isDir);
	}

	async rename(from: string, to: string, isDir: boolean) {
		if (!this.project) return;
		await this.save(from);
		await this.project.rename(from, to, isDir);
		const remap = (p: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);
		for (const [p, b] of [...this.buffers]) {
			const n = remap(p);
			if (n !== p) {
				this.buffers.delete(p);
				this.buffers.set(n, b);
				this.editor?.dropDoc(p);
			}
		}
		this.openTabs = this.openTabs.map(remap);
		if (this.activePath) this.activePath = remap(this.activePath);
		if (this.mainPath) this.mainPath = remap(this.mainPath);
	}

	// ---- compile ---------------------------------------------------------------

	scheduleCompile(delay = this.settings.compileDelay) {
		if (this.compileTimer) clearTimeout(this.compileTimer);
		this.compileTimer = setTimeout(() => this.compile(), delay);
	}

	async compile() {
		if (!this.client || !this.mainPath) return;
		if (this.compileRunning) {
			this.compileQueued = true;
			return;
		}
		this.compileRunning = true;
		this.compiling = true;
		const seq = ++this.compileSeq;
		try {
			const main = this.mainPath;
			const res = await this.client.compile(main, {
				enabled: this.devtools.enabled,
				outlines: this.devtools.outlines,
			});
			if (seq !== this.compileSeq) return;
			this.diagnostics = res.diagnostics.map((d) => ({ ...d, path: d.path.startsWith('/') ? d.path : '/' + d.path }));
			this.compileMs = res.ms;
			if (res.ok) {
				const prev = this.docPages;
				this.docPages = res.pages.map((p, i) => ({
					...p,
					svg: res.svgs[i] ?? (prev[i]?.hash === p.hash ? prev[i].svg : ''),
				}));
				this.geometry = res.geometry;
			}
		} catch (e) {
			console.error(e);
			this.diagnostics = [{ package: '', path: this.mainPath ?? '', severity: 'error', range: '0:0-0:0', message: String((e as Error).message) }];
		} finally {
			this.compileRunning = false;
			this.compiling = false;
			if (this.compileQueued) {
				this.compileQueued = false;
				this.scheduleCompile(0);
			}
		}
	}

	async exportPdf() {
		if (!this.client || !this.mainPath) return;
		const id = toast.loading('Exporting PDF…');
		try {
			const pdf = await this.client.pdf(this.mainPath);
			if (!pdf) throw new Error('compilation failed');
			const name = basename(this.mainPath).replace(/\.typ$/, '') + '.pdf';
			const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: 'application/pdf' }));
			const a = Object.assign(document.createElement('a'), { href: url, download: name });
			a.click();
			setTimeout(() => URL.revokeObjectURL(url), 5000);
			toast.success(`Exported ${name}`, { id });
		} catch (e) {
			toast.error('PDF export failed: ' + (e as Error).message, { id });
		}
	}

	async exportPdfToFolder() {
		if (!this.client || !this.mainPath || !this.project) return;
		const pdf = await this.client.pdf(this.mainPath);
		if (!pdf) return toast.error('PDF export failed');
		const path = this.mainPath.replace(/\.typ$/, '') + '.pdf';
		await this.project.write(path, pdf);
		toast.success(`Wrote ${path.slice(1)}`);
	}

	exportSvg() {
		if (!this.docPages.length || !this.mainPath) return;
		const name = basename(this.mainPath).replace(/\.typ$/, '') + '.svg';
		const gap = 10;
		const W = Math.max(...this.docPages.map((p) => p.width));
		let y = 0;
		const parts = this.docPages.map((p) => {
			const s = p.svg.replace('<svg ', `<svg x="0" y="${y}" `);
			y += p.height + gap;
			return s;
		});
		const merged = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${W} ${y - gap}" width="${W}pt" height="${y - gap}pt">${parts.join('')}</svg>`;
		const url = URL.createObjectURL(new Blob([merged], { type: 'image/svg+xml' }));
		Object.assign(document.createElement('a'), { href: url, download: name }).click();
		setTimeout(() => URL.revokeObjectURL(url), 5000);
	}

	// ---- preview interaction ----------------------------------------------

	/** click at (x, y) pt on page → jump to the source (or follow a link) */
	async jumpFromClick(page: number, x: number, y: number): Promise<JumpTarget | null> {
		if (!this.client) return null;
		const j = await this.client.jump(page, x, y);
		if (j?.kind === 'file' && !j.package) {
			await this.openFile(j.path);
			this.editor?.reveal(j.path, j.line, j.col);
			this.jumpOffset = this.cursor.offset;
		} else if (j?.kind === 'url') {
			window.open(j.url, '_blank', 'noopener');
		}
		return j;
	}

	inspect(page: number, x: number, y: number): Promise<InspectHit[]> {
		return this.client?.inspect(page, x, y) ?? Promise.resolve([]);
	}

	// ---- diagnostics helpers -------------------------------------------------

	revealDiagnostic(d: Diagnostic) {
		const m = /^(\d+):(\d+)-(\d+):(\d+)$/.exec(d.range);
		if (!m || d.package || !d.path) return;
		const [sl, sc, el, ec] = m.slice(1).map(Number);
		this.openFile(d.path).then(() => this.editor?.reveal(d.path, sl, sc, el, ec));
	}
}

export const app = new AppState();
