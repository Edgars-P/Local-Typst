// Local project access via the File System Access API, with change watching
// through FileSystemObserver (Chrome 129+) and a polling fallback.
import { get, set } from 'idb-keyval';

export interface FileMeta {
	path: string; // "/dir/file.typ"
	name: string;
	handle: FileSystemFileHandle;
	lastModified: number;
	size: number;
}

export interface TreeNode {
	path: string;
	name: string;
	kind: 'file' | 'directory';
	children?: TreeNode[];
}

export interface ScanResult {
	files: Map<string, FileMeta>;
	tree: TreeNode;
}

export type ChangeSet = { added: string[]; modified: string[]; removed: string[] };

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.svn', '.hg', '.idea', '.vscode', '__pycache__']);
const TEXT_EXT = new Set(['typ', 'bib', 'yml', 'yaml', 'toml', 'txt', 'csv', 'json', 'xml', 'md', 'svg', 'tex', 'cls', 'sty', 'html', 'css', 'js', 'ts', 'tsv', 'csl']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif']);
const FONT_EXT = new Set(['ttf', 'otf', 'ttc', 'otc', 'woff', 'woff2']);

export const ext = (p: string) => p.slice(p.lastIndexOf('.') + 1).toLowerCase();
export const isText = (p: string) => TEXT_EXT.has(ext(p));
export const isImage = (p: string) => IMAGE_EXT.has(ext(p));
export const isFont = (p: string) => FONT_EXT.has(ext(p)) && !/woff2?$/.test(ext(p));
export const basename = (p: string) => p.slice(p.lastIndexOf('/') + 1);
export const dirname = (p: string) => p.slice(0, p.lastIndexOf('/')) || '/';

export const fsSupported = () => typeof window !== 'undefined' && 'showDirectoryPicker' in window;
export const observerSupported = () => typeof window !== 'undefined' && 'FileSystemObserver' in window;

interface RecentEntry {
	name: string;
	handle: FileSystemDirectoryHandle;
	openedAt: number;
	main?: string;
}

export async function getRecent(): Promise<RecentEntry[]> {
	return ((await get('recent-projects')) as RecentEntry[] | undefined) ?? [];
}

export async function rememberRecent(handle: FileSystemDirectoryHandle, main?: string) {
	const list = await getRecent();
	const rest = [];
	for (const r of list) if (!(await r.handle.isSameEntry(handle))) rest.push(r);
	await set('recent-projects', [{ name: handle.name, handle, openedAt: Date.now(), main }, ...rest].slice(0, 10));
}

export async function forgetRecent(handle: FileSystemDirectoryHandle) {
	const list = await getRecent();
	const rest = [];
	for (const r of list) if (!(await r.handle.isSameEntry(handle))) rest.push(r);
	await set('recent-projects', rest);
}

export async function ensurePermission(handle: FileSystemHandle, write = true): Promise<boolean> {
	const opts = { mode: write ? 'readwrite' : 'read' } as const;
	const h = handle as any;
	if (!h.queryPermission) return true; // e.g. OPFS handles
	try {
		if ((await h.queryPermission(opts)) === 'granted') return true;
		return (await h.requestPermission(opts)) === 'granted';
	} catch {
		return true;
	}
}

export class Project {
	root: FileSystemDirectoryHandle;
	files = new Map<string, FileMeta>();
	private observer: any = null;
	private pollTimer: ReturnType<typeof setInterval> | null = null;
	private rescanTimer: ReturnType<typeof setTimeout> | null = null;
	private scanning = false;
	private paused = 0;
	onChange: ((c: ChangeSet, tree: TreeNode) => void) | null = null;
	/** paths whose next detected modification should be ignored (we wrote them) */
	private selfWrites = new Map<string, number>();
	private treeSig = '';

	static sig(t: TreeNode): string {
		return t.path + (t.children ? '[' + t.children.map(Project.sig).join(',') + ']' : '');
	}

	constructor(root: FileSystemDirectoryHandle) {
		this.root = root;
	}

	get name() {
		return this.root.name;
	}

	static async pick(): Promise<Project> {
		const handle: FileSystemDirectoryHandle = await (window as any).showDirectoryPicker({ mode: 'readwrite', id: 'typst-local' });
		return new Project(handle);
	}

	async scan(): Promise<ScanResult> {
		const files = new Map<string, FileMeta>();
		const walk = async (dir: FileSystemDirectoryHandle, prefix: string): Promise<TreeNode[]> => {
			const nodes: TreeNode[] = [];
			const visit = async (name: string, h: FileSystemHandle) => {
				const path = `${prefix}/${name}`;
				if (h.kind === 'directory') {
					if (IGNORED_DIRS.has(name) || name.startsWith('.')) return;
					nodes.push({ path, name, kind: 'directory', children: await walk(h as FileSystemDirectoryHandle, path) });
				} else {
					if (name.endsWith('.crswap')) return; // Chrome's temporary file while we write
					try {
						const f = await (h as FileSystemFileHandle).getFile();
						files.set(path, { path, name, handle: h as FileSystemFileHandle, lastModified: f.lastModified, size: f.size });
						nodes.push({ path, name, kind: 'file' });
					} catch {
						/* file vanished mid-scan */
					}
				}
			};
			const pending: Promise<void>[] = [];
			for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) pending.push(visit(name, h));
			await Promise.all(pending);
			nodes.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.kind === 'directory' ? -1 : 1));
			return nodes;
		};
		const children = await walk(this.root, '');
		return { files, tree: { path: '/', name: this.root.name, kind: 'directory', children } };
	}

	async load(): Promise<TreeNode> {
		const { files, tree } = await this.scan();
		this.files = files;
		this.treeSig = Project.sig(tree);
		return tree;
	}

	async read(path: string): Promise<Uint8Array> {
		const meta = this.files.get(path);
		const handle = meta?.handle ?? (await this.fileHandle(path));
		return new Uint8Array(await (await handle.getFile()).arrayBuffer());
	}

	/** the file differs from what the last scan or write saw */
	async changedOnDisk(path: string): Promise<boolean> {
		const meta = this.files.get(path);
		if (!meta) return false;
		try {
			const f = await meta.handle.getFile();
			return f.lastModified !== meta.lastModified || f.size !== meta.size;
		} catch {
			return false;
		}
	}

	/** reading failed (e.g. the file was being replaced): have a later scan report it again */
	retryLater(path: string) {
		const meta = this.files.get(path);
		if (meta) this.files.set(path, { ...meta, lastModified: -1 });
		this.scheduleRescan(500);
	}

	async readText(path: string): Promise<string> {
		return new TextDecoder().decode(await this.read(path));
	}

	private async dirHandle(path: string, create = false): Promise<FileSystemDirectoryHandle> {
		let dir = this.root;
		for (const part of path.split('/').filter(Boolean)) dir = await dir.getDirectoryHandle(part, { create });
		return dir;
	}

	private async fileHandle(path: string, create = false): Promise<FileSystemFileHandle> {
		const dir = await this.dirHandle(dirname(path), create);
		return dir.getFileHandle(basename(path), { create });
	}

	async write(path: string, data: string | Uint8Array): Promise<void> {
		const handle = await this.fileHandle(path, true);
		const w = await handle.createWritable();
		await w.write(data as any);
		await w.close();
		const f = await handle.getFile();
		this.selfWrites.set(path, f.lastModified);
		const prev = this.files.get(path);
		this.files.set(path, { path, name: basename(path), handle, lastModified: f.lastModified, size: f.size });
		if (!prev) this.scheduleRescan(0);
	}

	async createDir(path: string) {
		await this.dirHandle(path, true);
		this.scheduleRescan(0);
	}

	async remove(path: string, isDir: boolean) {
		const parent = await this.dirHandle(dirname(path));
		await parent.removeEntry(basename(path), { recursive: isDir });
		this.scheduleRescan(0);
	}

	async rename(from: string, to: string, isDir: boolean) {
		if (isDir) {
			// copy recursively, then remove
			const copy = async (src: string, dst: string) => {
				await this.dirHandle(dst, true);
				for (const [p] of this.files) {
					if (p.startsWith(src + '/')) await this.write(dst + p.slice(src.length), await this.read(p));
				}
			};
			await copy(from, to);
			await this.remove(from, true);
			return;
		}
		const h = this.files.get(from)?.handle as any;
		if (h?.move && dirname(from) === dirname(to)) {
			await h.move(basename(to));
		} else {
			await this.write(to, await this.read(from));
			await this.remove(from, false);
		}
		this.scheduleRescan(0);
	}

	// ---- watching -------------------------------------------------------

	watch() {
		this.unwatch();
		const W = (window as any).FileSystemObserver;
		if (W) {
			try {
				this.observer = new W(() => this.scheduleRescan(60));
				this.observer.observe(this.root, { recursive: true });
			} catch (e) {
				console.warn('FileSystemObserver failed, falling back to polling', e);
				this.observer = null;
			}
		}
		// polling is kept as a slow safety net even with the observer
		this.pollTimer = setInterval(() => this.scheduleRescan(0), this.observer ? 10000 : 1500);
	}

	get watchMode(): 'observer' | 'polling' | 'off' {
		return this.observer ? 'observer' : this.pollTimer ? 'polling' : 'off';
	}

	unwatch() {
		this.observer?.disconnect?.();
		this.observer = null;
		if (this.pollTimer) clearInterval(this.pollTimer);
		this.pollTimer = null;
		if (this.rescanTimer) clearTimeout(this.rescanTimer);
		this.rescanTimer = null;
	}

	scheduleRescan(delay: number) {
		if (this.rescanTimer) clearTimeout(this.rescanTimer);
		this.rescanTimer = setTimeout(() => this.rescan(), delay);
	}

	/** run a multi-step operation without reporting its intermediate states as changes */
	async withoutScans<T>(run: () => Promise<T>): Promise<T> {
		this.paused++;
		try {
			return await run();
		} finally {
			this.paused--;
			this.scheduleRescan(0);
		}
	}

	private async rescan() {
		if (this.scanning || this.paused) return this.scheduleRescan(100);
		this.scanning = true;
		try {
			const { files, tree } = await this.scan();
			if (this.paused) return this.scheduleRescan(100); // may have seen a half-done operation
			const change: ChangeSet = { added: [], modified: [], removed: [] };
			for (const [p, m] of files) {
				const old = this.files.get(p);
				if (!old) change.added.push(p);
				else if (old.lastModified !== m.lastModified || old.size !== m.size) {
					if (this.selfWrites.get(p) === m.lastModified) continue;
					change.modified.push(p);
				}
			}
			for (const p of this.files.keys()) if (!files.has(p)) change.removed.push(p);
			const sig = Project.sig(tree);
			const treeChanged = sig !== this.treeSig;
			this.treeSig = sig;
			this.files = files;
			if (treeChanged || change.modified.length) this.onChange?.(change, tree);
		} catch (e) {
			console.warn('rescan failed', e);
		} finally {
			this.scanning = false;
		}
	}
}
