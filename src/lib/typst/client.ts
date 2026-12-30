import type { CompileResponse, CompletionResponse, DevtoolsOptions, InspectHit, JumpTarget, PageSvg, WorkerRequest, WorkerResponse } from './protocol';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

export class CompilerClient {
	private worker: Worker;
	private seq = 0;
	private pending = new Map<number, Pending>();
	ready: Promise<void>;
	/** the worker crashed or was terminated; a new client is needed */
	dead = false;

	constructor(fonts: Uint8Array[] = []) {
		this.worker = new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
			const p = this.pending.get(ev.data.id);
			if (!p) return;
			this.pending.delete(ev.data.id);
			if (ev.data.ok) p.resolve(ev.data.result);
			else {
				if (ev.data.fatal) this.dead = true;
				p.reject(new Error(ev.data.error));
			}
		};
		this.worker.onerror = (e) => this.fail(new Error(e.message || 'the compiler worker failed'));
		this.ready = this.call({ kind: 'init', fonts }).then(() => undefined);
	}

	/** reject everything outstanding, so that no caller waits forever */
	private fail(e: Error) {
		this.dead = true;
		for (const p of this.pending.values()) p.reject(e);
		this.pending.clear();
	}

	private call<T>(req: DistributiveOmit<WorkerRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
		const id = ++this.seq;
		return new Promise<T>((resolve, reject) => {
			if (this.dead) return reject(new Error('the compiler is not running'));
			this.pending.set(id, { resolve, reject });
			this.worker.postMessage({ ...req, id }, transfer);
		});
	}

	/** The file contents are transferred to the worker: don't use the arrays afterwards. */
	setFiles(files: [string, Uint8Array][], removed: string[] = [], reset = false) {
		return this.call<boolean>({ kind: 'files', files, removed, reset }, [...new Set(files.map(([, d]) => d.buffer as ArrayBuffer))]);
	}
	compile(main: string, devtools: DevtoolsOptions, want: [number, string | null][]) {
		return this.call<CompileResponse>({ kind: 'compile', main, devtools, want });
	}
	svg(pages: number[]) {
		return this.call<PageSvg[]>({ kind: 'svg', pages });
	}
	pdf(main: string) {
		return this.call<Uint8Array | undefined>({ kind: 'pdf', main });
	}
	jump(page: number, x: number, y: number) {
		return this.call<JumpTarget | null>({ kind: 'jump', page, x, y });
	}
	/** `null` when a newer cursor query replaced this one */
	cursor(path: string, offset: number) {
		return this.call<[number, number, number, number][] | null>({ kind: 'cursor', path, offset });
	}
	complete(path: string, offset: number, explicit: boolean) {
		return this.call<CompletionResponse | null>({ kind: 'complete', path, offset, explicit });
	}
	tooltip(path: string, offset: number) {
		return this.call<string | null>({ kind: 'tooltip', path, offset });
	}
	inspect(page: number, x: number, y: number) {
		return this.call<InspectHit[]>({ kind: 'inspect', page, x, y });
	}
	terminate() {
		this.worker.terminate();
		this.fail(new Error('the compiler was restarted'));
	}
}
