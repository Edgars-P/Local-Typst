import { toast } from 'svelte-sonner';
import { CompilerClient } from '$lib/typst/client';
import type { Diagnostic, PageGeometry, PageInfo, PageSvg, JumpTarget, InspectHit } from '$lib/typst/protocol';
import { Buffers, type TextSource } from './buffers';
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
/** rendered pages kept around for scrolling back */
const SVG_CACHE_PAGES = 48;
/** pages rendered ahead of the visible range */
const PREFETCH_PAGES = 3;
/** how long typing waits for the compiler before falling back to the built-in completions */
const COMPLETION_TIMEOUT = 250;

const timeout = (ms: number) => new Promise<null>((r) => setTimeout(() => r(null), ms));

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
	tree = $state.raw<TreeNode | null>(null);
	activePath = $state<string | null>(null);
	mainPath = $state<string | null>(null);
	openTabs = $state<string[]>([]);
	dirty = $state<Set<string>>(new Set());
	conflicts = $state<Set<string>>(new Set());
	diagnostics = $state.raw<Diagnostic[]>([]);
	/** pages of the last successful compile */
	docPages = $state.raw<PageInfo[]>([]);
	/** markup of the pages on screen, by page index; may briefly lag behind `docPages` */
	pageSvgs = $state.raw<Record<number, PageSvg>>({});
	/** bumped shortly after the text of a file changed */
	textVersion = $state(0);
	/** page geometry from the devtools instrumentation */
	geometry = $state.raw<PageGeometry[]>([]);
	/** positions in the preview matching the editor cursor */
	cursorMarks = $state.raw<{ page: number; x: number; y: number; h: number; seq: number; ripple: boolean; scroll: boolean }[]>([]);
	/** set when the cursor was moved by a click in the preview: no echo ripple/scroll back */
	private jumpOffset: number | null = null;
	private lastRipple = '';
	compiling = $state(false);
	compileMs = $state<number | null>(null);
	compilerReady = $state(false);
	compilerError = $state<string | null>(null);
	/** the last compile crashed, so pages that weren't rendered before it are unavailable */
	compilerCrashed = $state(false);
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
	buffers = new Buffers();
	editor: EditorApi | null = null;

	private client: CompilerClient | null = null;
	private fontSig = '';
	private compileTimer: ReturnType<typeof setTimeout> | null = null;
	private saveTimers = new Map<string, ReturnType<typeof setTimeout>>();
	private compileSeq = 0;
	/** when the oldest edit that isn't compiled yet was scheduled */
	private compileSince: number | null = null;
	/** edited files that the compiler doesn't have yet */
	private unsent = new Set<string>();
	private textTimer: ReturnType<typeof setTimeout> | null = null;
	/** file contents as we last read or wrote them, to tell our own writes from others' */
	private onDisk = new Map<string, string>();
	/** open files with Windows line endings on disk; the editor and buffers only use \n */
	private crlf = new Set<string>();
	private saving = new Map<string, { text: string; done: Promise<void> }>();
	private visible: [first: number, last: number] = [0, -1];
	private svgCache = new Map<string, string>();
	private svgLoading = false;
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
			this.sendEdits();
			const request = this.client.complete(path, ctx.pos, ctx.explicit);
			request.catch(() => {}); // may lose the race below
			const r = await (ctx.explicit ? request : Promise.race([request, timeout(COMPLETION_TIMEOUT)]));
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
					this.sendEdits();
					const pos = await this.client?.cursor(path, off).catch(() => null);
					if (!pos || path !== this.activePath) return;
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
		// don't leave edits waiting for the autosave timer when the tab goes away
		document.addEventListener('visibilitychange', () => {
			if (document.visibilityState === 'hidden' && this.settings.autosave) void this.flushAutosave();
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
		if (!(await this.closeProject())) return;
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

	/** returns false if the user chose to keep the project open */
	async closeProject(userInitiated = false): Promise<boolean> {
		if (this.settings.autosave) await this.flushAutosave();
		if (this.dirty.size) {
			const names = [...this.dirty].map(basename).join(', ');
			if (!confirm(`Discard unsaved changes to ${names}?`)) return false;
		}
		if (userInitiated) sessionStorage.setItem('typst-local:closed', '1');
		if (this.project) this.project.onChange = null;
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
		this.pageSvgs = {};
		this.svgCache.clear();
		this.onDisk.clear();
		this.crlf.clear();
		this.unsent.clear();
		this.compileSeq++; // drop the result of a running compile
		if (this.compileTimer) clearTimeout(this.compileTimer);
		this.compileSince = null;
		this.geometry = [];
		this.cursorMarks = [];
		this.diagnostics = [];
		this.watchMode = 'off';
		for (const t of this.saveTimers.values()) clearTimeout(t);
		this.saveTimers.clear();
		return true;
	}

	private async getClient(fonts: Uint8Array[], sig: string) {
		if (!this.client || this.client.dead || sig !== this.fontSig) {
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
				this.client.terminate(); // the next compile starts a new one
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
		const fonts = await Promise.all(fontPaths.map((f) => p.read(f)));
		const sig = fontPaths.map((f) => `${f}:${p.files.get(f)!.lastModified}`).join('|');
		const { client } = await this.getClient(fonts, sig);
		const paths = [...p.files.values()].filter((m) => m.size <= MAX_FILE_BYTES && !isFont(m.path)).map((m) => m.path);
		const fromDisk = new Map<string, Uint8Array>();
		await Promise.all(
			paths.filter((f) => !this.buffers.has(f)).map(async (f) => {
				const data = await this.tryRead(p, f);
				if (data) fromDisk.set(f, data);
			}),
		);
		// buffers are read last: they may have been edited while we waited
		this.unsent.clear();
		const batch: [string, Uint8Array][] = [];
		for (const f of paths) {
			const data = this.buffers.has(f) ? enc.encode(this.buffers.get(f)) : fromDisk.get(f);
			if (data) batch.push([f, data]);
		}
		await client.setFiles(batch, [], true);
	}

	private async tryRead(p: Project, path: string): Promise<Uint8Array | null> {
		try {
			return await p.read(path);
		} catch (e) {
			console.warn(`could not read ${path}, will retry`, e);
			p.retryLater(path);
			return null;
		}
	}

	/** decode an open file, remembering its line endings for saving */
	private decode(path: string, data: Uint8Array): string {
		const text = new TextDecoder().decode(data);
		if (text.includes('\r\n')) this.crlf.add(path);
		else this.crlf.delete(path);
		return text.replace(/\r\n?/g, '\n');
	}

	/** the file changed on disk while it has unsaved edits: let the user decide */
	private markConflict(path: string) {
		clearTimeout(this.saveTimers.get(path)); // autosave must not decide for them
		this.conflicts = new Set(this.conflicts).add(path);
		toast.warning(`${basename(path)} changed on disk`, {
			description: 'You have unsaved edits. Reload from disk, or save to keep yours.',
			action: { label: 'Reload', onClick: () => this.reloadFromDisk(path) },
			duration: 15000,
		});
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
				const data = await this.tryRead(p, path);
				if (p !== this.project) return;
				if (!data) continue;
				if (this.buffers.has(path)) {
					const text = this.decode(path, data);
					// our own write, possibly already outdated by further typing
					if (text === this.onDisk.get(path) || text === this.saving.get(path)?.text) {
						if (c.added.includes(path)) this.unsent.add(path); // e.g. renamed
						continue;
					}
					this.onDisk.set(path, text);
					if (text === this.buffers.get(path)) continue;
					if (this.dirty.has(path)) {
						this.markConflict(path);
						continue;
					}
					this.buffers.set(path, text);
					this.touchText();
					this.editor?.replaceDoc(path, text);
					this.unsent.add(path);
				} else batch.push([path, data]);
			}
			await this.client?.setFiles(batch, c.removed);
		}
		for (const path of c.removed) {
			this.buffers.delete(path);
			this.onDisk.delete(path);
			this.crlf.delete(path);
			this.unsent.delete(path);
			if (this.dirty.delete(path)) this.dirty = new Set(this.dirty);
			this.editor?.dropDoc(path);
			this.openTabs = this.openTabs.filter((t) => t !== path);
			if (this.activePath === path) this.activePath = this.openTabs[0] ?? null;
			if (this.mainPath === path) this.mainPath = null;
		}
		this.scheduleCompile(0);
	}

	async reloadFromDisk(path: string) {
		if (!this.project) return;
		const text = this.decode(path, await this.project.read(path));
		clearTimeout(this.saveTimers.get(path));
		this.buffers.set(path, text);
		this.onDisk.set(path, text);
		this.unsent.delete(path);
		this.dirty.delete(path);
		this.dirty = new Set(this.dirty);
		this.conflicts.delete(path);
		this.conflicts = new Set(this.conflicts);
		this.touchText();
		this.editor?.replaceDoc(path, text);
		await this.client?.setFiles([[path, enc.encode(text)]]);
		this.scheduleCompile(0);
	}

	// ---- files ---------------------------------------------------------------

	async openFile(path: string) {
		if (!this.project) return;
		if (isText(path) && !this.buffers.has(path)) {
			const data = await this.project.read(path);
			if (!this.buffers.has(path)) {
				const text = this.decode(path, data);
				this.buffers.set(path, text);
				this.onDisk.set(path, text);
				// offsets have to mean the same in the editor and the compiler
				if (this.crlf.has(path)) {
					this.unsent.add(path);
					this.scheduleCompile();
				}
			}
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
	edit(path: string, text: TextSource) {
		this.buffers.set(path, text);
		if (!this.dirty.has(path)) {
			this.dirty.add(path);
			this.dirty = new Set(this.dirty);
		}
		this.unsent.add(path);
		this.scheduleCompile();
		this.touchText();
		if (this.settings.autosave && !this.conflicts.has(path)) this.scheduleSave(path);
	}

	/** hand the latest text of edited files to the compiler */
	private sendEdits() {
		if (!this.client || !this.unsent.size) return;
		const batch = [...this.unsent].filter((p) => this.buffers.has(p)).map((p): [string, Uint8Array] => [p, enc.encode(this.buffers.get(p))]);
		this.unsent.clear();
		this.client.setFiles(batch).catch((e) => console.warn('sending edits failed', e));
	}

	private touchText() {
		this.textTimer ??= setTimeout(() => {
			this.textTimer = null;
			this.textVersion++;
		}, 300);
	}

	private scheduleSave(path: string) {
		clearTimeout(this.saveTimers.get(path));
		this.saveTimers.set(
			path,
			setTimeout(() => this.autosave(path), this.settings.autosaveDelay),
		);
	}

	private async autosave(path: string) {
		const project = this.project;
		if (!project || this.conflicts.has(path)) return;
		if (await project.changedOnDisk(path)) {
			// someone else wrote it just now: have that looked at first (it may be a conflict)
			project.scheduleRescan(0);
			if (project === this.project && !this.conflicts.has(path)) this.scheduleSave(path);
			return;
		}
		if (project === this.project && !this.conflicts.has(path)) await this.save(path);
	}

	async save(path = this.activePath) {
		if (!path || !this.project) return;
		const project = this.project;
		clearTimeout(this.saveTimers.get(path));
		// one write at a time per file, so that an older text can't land last
		for (let s = this.saving.get(path); s; s = this.saving.get(path)) await s.done;
		const text = this.buffers.get(path);
		if (text === undefined || project !== this.project) return;
		let finished!: () => void;
		this.saving.set(path, { text, done: new Promise((r) => (finished = r)) });
		try {
			await project.write(path, this.crlf.has(path) ? text.replace(/\n/g, '\r\n') : text);
			if (project !== this.project) return;
			this.onDisk.set(path, text);
			if (this.buffers.get(path) === text) {
				this.dirty.delete(path);
				this.dirty = new Set(this.dirty);
			}
			this.conflicts.delete(path);
			this.conflicts = new Set(this.conflicts);
		} catch (e) {
			toast.error(`Could not save ${basename(path)}: ${(e as Error).message}`);
		} finally {
			this.saving.delete(path);
			finished();
		}
	}

	/** write pending edits now, except where the file also changed on disk */
	private async flushAutosave() {
		await Promise.all([...this.dirty].map((p) => this.autosave(p)));
	}

	async saveAll() {
		for (const p of [...this.dirty]) await this.save(p);
	}

	async createFile(path: string, content = '') {
		if (!this.project) return;
		if (this.project.files.has(path)) {
			toast.info(`${basename(path)} already exists`);
			return this.openFile(path);
		}
		await this.project.write(path, content);
		this.buffers.set(path, content);
		this.onDisk.set(path, content);
		await this.client?.setFiles([[path, enc.encode(content)]]);
		this.tree = (await this.project.scan()).tree;
		await this.openFile(path);
	}

	async importFiles(dir: string, files: FileList | File[]) {
		if (!this.project) return;
		for (const f of Array.from(files)) {
			const data = new Uint8Array(await f.arrayBuffer());
			const path = `${dir === '/' ? '' : dir}/${f.name}`;
			const open = this.buffers.has(path);
			clearTimeout(this.saveTimers.get(path));
			await this.saving.get(path)?.done;
			await this.project.write(path, data);
			if (open && this.dirty.has(path)) {
				this.onDisk.set(path, this.decode(path, data));
				this.markConflict(path);
			} else if (open) await this.reloadFromDisk(path);
			else await this.client?.setFiles([[path, data]]);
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
		const project = this.project;
		// a scan halfway through would take the old files for deleted and close them
		await project?.withoutScans(() => this.renameNow(project, from, to, isDir));
	}

	private async renameNow(project: Project, from: string, to: string, isDir: boolean) {
		const remap = (p: string) => (p === from ? to : p.startsWith(from + '/') ? to + p.slice(from.length) : p);
		// conflicting files keep their unsaved state under the new name
		for (const p of [...this.dirty]) if (remap(p) !== p && !this.conflicts.has(p)) await this.save(p);
		await project.rename(from, to, isDir);
		for (const p of this.buffers.paths()) {
			const n = remap(p);
			if (n !== p) {
				clearTimeout(this.saveTimers.get(p));
				this.buffers.set(n, this.buffers.get(p)!);
				const disk = this.onDisk.get(p);
				if (disk !== undefined) this.onDisk.set(n, disk);
				if (this.crlf.delete(p)) this.crlf.add(n);
				this.buffers.delete(p);
				this.onDisk.delete(p);
				this.unsent.delete(p);
				this.unsent.add(n);
				this.editor?.dropDoc(p);
			}
		}
		this.dirty = new Set([...this.dirty].map(remap));
		this.conflicts = new Set([...this.conflicts].map(remap));
		if (this.settings.autosave) for (const p of this.dirty) if (!this.conflicts.has(p)) this.scheduleSave(p);
		this.openTabs = this.openTabs.map(remap);
		if (this.activePath) this.activePath = remap(this.activePath);
		if (this.mainPath) this.mainPath = remap(this.mainPath);
		if (isDir) {
			// the copies were registered as our own writes, so no scan reports them
			const batch: [string, Uint8Array][] = [];
			for (const p of [...project.files.keys()]) {
				if (!p.startsWith(to + '/') || this.buffers.has(p) || isFont(p)) continue;
				const data = await this.tryRead(project, p);
				if (data) batch.push([p, data]);
			}
			if (project !== this.project) return;
			await this.client?.setFiles(batch);
		}
		this.scheduleCompile(0);
	}

	// ---- compile ---------------------------------------------------------------

	/**
	 * Compile after a pause in typing, but keep the preview moving during continuous
	 * typing as well. Both waits adapt to how long this document takes to compile.
	 */
	scheduleCompile(delay?: number) {
		const last = this.compileMs ?? 0;
		delay ??= Math.min(this.settings.compileDelay, 20 + last);
		const now = performance.now();
		this.compileSince ??= now;
		const latest = this.compileSince + Math.max(250, last * 2);
		if (this.compileTimer) clearTimeout(this.compileTimer);
		this.compileTimer = setTimeout(() => this.compile(), Math.max(0, Math.min(delay, latest - now)));
	}

	async compile() {
		if (!this.client || !this.mainPath) return;
		if (this.compileRunning) {
			this.compileQueued = true;
			return;
		}
		this.compileRunning = true;
		this.compiling = true;
		this.compileSince = null;
		const seq = ++this.compileSeq;
		let client = this.client;
		try {
			const main = this.mainPath;
			if (client.dead) await this.syncAllFiles(); // restarts it
			client = this.client;
			this.sendEdits();
			const [first, end] = this.visible;
			const want: [number, string | null][] = [];
			for (let i = first; i <= end; i++) want.push([i, this.pageSvgs[i]?.hash ?? null]);
			const res = await client.compile(main, { enabled: this.devtools.enabled, outlines: this.devtools.outlines }, want);
			if (seq !== this.compileSeq) return;
			this.diagnostics = res.diagnostics.map((d) => ({ ...d, path: d.path.startsWith('/') ? d.path : '/' + d.path }));
			this.compileMs = res.ms;
			this.compilerCrashed = false;
			if (res.ok) {
				this.docPages = res.pages;
				this.geometry = res.geometry;
				for (const s of res.svgs) this.cacheSvg(s);
				void this.loadSvgs();
			}
		} catch (e) {
			if (seq !== this.compileSeq) return;
			if (client !== this.client) {
				this.compileQueued = true; // replaced meanwhile, e.g. for new fonts
				return;
			}
			console.error(e);
			this.compilerCrashed = !!this.client?.dead;
			this.diagnostics = [{ package: '', path: this.mainPath ?? '', severity: 'error', range: '0:0-0:0', message: String((e as Error).message) + (this.client?.dead ? ' (the compiler crashed; it restarts with the next change)' : '') }];
		} finally {
			this.compileRunning = false;
			this.compiling = false;
			if (this.compileQueued) {
				this.compileQueued = false;
				this.scheduleCompile(0);
			}
		}
	}

	// ---- page rendering --------------------------------------------------------

	/** the preview reports which pages are on (or close to) the screen */
	setVisiblePages(first: number, last: number) {
		this.visible = [first, last];
		void this.loadSvgs();
	}

	private cacheSvg(s: PageSvg) {
		this.svgCache.delete(s.hash);
		this.svgCache.set(s.hash, s.svg);
		if (this.svgCache.size > SVG_CACHE_PAGES) this.svgCache.delete(this.svgCache.keys().next().value!);
	}

	/** show what is cached for the visible pages; returns the pages still missing */
	private showSvgs(): number[] {
		const [first, last] = this.visible;
		const next: Record<number, PageSvg> = {};
		const missing: number[] = [];
		let changed = false;
		for (let i = first; i <= last; i++) {
			const hash = this.docPages[i]?.hash;
			if (hash === undefined) continue;
			const shown = this.pageSvgs[i];
			const svg = shown?.hash === hash ? shown.svg : this.svgCache.get(hash);
			if (svg === undefined) {
				missing.push(i);
				if (shown) next[i] = shown; // the old rendering is better than a blank page
			} else next[i] = shown?.hash === hash ? shown : { page: i, hash, svg };
			if (next[i] !== shown) changed = true;
		}
		if (changed || Object.keys(this.pageSvgs).length !== Object.keys(next).length) this.pageSvgs = next;
		return missing;
	}

	/** fetch missing pages one by one, visible ones first, then a few around them */
	private async loadSvgs() {
		let missing = this.showSvgs();
		if (this.svgLoading) return; // the running loop picks up the new range
		this.svgLoading = true;
		try {
			for (;;) {
				const [first, last] = this.visible;
				let page = missing[0];
				for (let d = 1; page === undefined && d <= PREFETCH_PAGES && last >= first; d++) {
					page = [last + d, first - d].find((i) => this.docPages[i] && !this.svgCache.has(this.docPages[i].hash))!;
				}
				if (page === undefined || !this.client) return;
				const wanted = this.docPages[page].hash;
				const [svg] = await this.client.svg([page]);
				if (svg) this.cacheSvg(svg);
				// the worker already has a newer document: its compile result will follow
				if (svg?.hash !== wanted && this.docPages[page]?.hash === wanted) return void this.showSvgs();
				missing = this.showSvgs();
			}
		} catch (e) {
			console.warn('rendering a page failed', e);
		} finally {
			this.svgLoading = false;
		}
	}

	/** PDF bytes of the current text */
	private async renderPdf(): Promise<Uint8Array> {
		this.sendEdits();
		try {
			const pdf = await this.client!.pdf(this.mainPath!);
			if (!pdf) throw new Error('compilation failed');
			return pdf;
		} finally {
			// the worker's current document is now the exported one
			this.scheduleCompile(0);
		}
	}

	async exportPdf() {
		if (!this.client || !this.mainPath) return;
		const id = toast.loading('Exporting PDF…');
		try {
			const pdf = await this.renderPdf();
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
		const path = this.mainPath.replace(/\.typ$/, '') + '.pdf';
		try {
			await this.project.write(path, await this.renderPdf());
			toast.success(`Wrote ${path.slice(1)}`);
		} catch (e) {
			toast.error('PDF export failed: ' + (e as Error).message);
		}
	}

	async exportSvg() {
		if (!this.client || !this.docPages.length || !this.mainPath) return;
		const pages = this.docPages;
		let svgs: PageSvg[];
		try {
			svgs = await this.client.svg(pages.map((_, i) => i));
			if (svgs.length !== pages.length) throw new Error('the document changed, please try again');
		} catch (e) {
			return void toast.error('SVG export failed: ' + (e as Error).message);
		}
		const name = basename(this.mainPath).replace(/\.typ$/, '') + '.svg';
		const gap = 10;
		const W = Math.max(...pages.map((p) => p.width));
		let y = 0;
		const parts = pages.map((p, i) => {
			const s = svgs[i].svg.replace('<svg ', `<svg x="0" y="${y}" `);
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

	/** documentation or value of what is at `offset` in the source */
	async tooltip(path: string, offset: number): Promise<string | null> {
		if (!this.client || !path.endsWith('.typ')) return null;
		this.sendEdits();
		return this.client.tooltip(path, offset).catch(() => null);
	}

	inspect(page: number, x: number, y: number): Promise<InspectHit[]> {
		return this.client?.inspect(page, x, y).catch(() => []) ?? Promise.resolve([]);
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
