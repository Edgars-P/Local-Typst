import type { CompileResponse, CompletionResponse, DevtoolsOptions, InspectHit, JumpTarget, WorkerRequest, WorkerResponse } from './protocol';

type Pending = { resolve: (v: any) => void; reject: (e: Error) => void };
type DistributiveOmit<T, K extends keyof any> = T extends unknown ? Omit<T, K> : never;

export class CompilerClient {
	private worker: Worker;
	private seq = 0;
	private pending = new Map<number, Pending>();
	ready: Promise<void>;

	constructor(fonts: Uint8Array[] = []) {
		this.worker = new Worker(new URL('./compiler.worker.ts', import.meta.url), { type: 'module' });
		this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
			const p = this.pending.get(ev.data.id);
			if (!p) return;
			this.pending.delete(ev.data.id);
			if (ev.data.ok) p.resolve(ev.data.result);
			else p.reject(new Error(ev.data.error));
		};
		this.ready = this.call({ kind: 'init', fonts }).then(() => undefined);
	}

	private call<T>(req: DistributiveOmit<WorkerRequest, 'id'>, transfer: Transferable[] = []): Promise<T> {
		const id = ++this.seq;
		return new Promise<T>((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.worker.postMessage({ ...req, id }, transfer);
		});
	}

	setFiles(files: [string, Uint8Array][], removed: string[] = [], reset = false) {
		return this.call<boolean>({ kind: 'files', files, removed, reset });
	}
	compile(main: string, devtools: DevtoolsOptions) {
		return this.call<CompileResponse>({ kind: 'compile', main, devtools });
	}
	pdf(main: string) {
		return this.call<Uint8Array | undefined>({ kind: 'pdf', main });
	}
	jump(page: number, x: number, y: number) {
		return this.call<JumpTarget | null>({ kind: 'jump', page, x, y });
	}
	cursor(path: string, offset: number) {
		return this.call<[number, number, number, number][]>({ kind: 'cursor', path, offset });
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
	}
}
