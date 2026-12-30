export interface Diagnostic {
	package: string;
	path: string;
	severity: 'error' | 'warning' | string;
	/** "startLine:startCol-endLine:endCol", 0-based, UTF-16 columns */
	range: string;
	message: string;
	hints?: string[];
}

export interface DevtoolsOptions {
	/** inject layout instrumentation (page metadata) */
	enabled: boolean;
	/** outline blocks/boxes via show-set rules */
	outlines: boolean;
}

export interface PageGeometry {
	page: number;
	width: number | null;
	height: number | null;
	margin: { left: number; top: number; right: number; bottom: number };
	columns: number;
	gutter: number | null;
}

export interface PageInfo {
	width: number;
	height: number;
	hash: string;
}

export interface PageSvg {
	page: number;
	hash: string;
	svg: string;
}

export interface CompileResponse {
	ok: boolean;
	diagnostics: Diagnostic[];
	pages: PageInfo[];
	/** svg markup of the `want`ed pages whose hash changed */
	svgs: PageSvg[];
	geometry: PageGeometry[];
	ms: number;
}

export interface SourceLoc {
	path: string;
	package: string | null;
	line: number;
	col: number;
	offset: number;
}

export type JumpTarget =
	| { kind: 'file'; path: string; package: string | null; line: number; col: number }
	| { kind: 'url'; url: string }
	| { kind: 'position'; page: number; x: number; y: number };

export interface InspectHit {
	kind: 'block' | 'frame' | 'text' | 'shape' | 'image' | string;
	name: string | null;
	x: number;
	y: number;
	w: number;
	h: number;
	loc: SourceLoc | null;
	snippet: string | null;
	detail: string | null;
}

export interface CompletionResponse {
	from: number;
	items: { label: string; apply: string | null; detail: string | null; kind: string }[];
}

export type WorkerRequest =
	| { id: number; kind: 'init'; fonts: Uint8Array[] }
	| { id: number; kind: 'files'; reset: boolean; files: [string, Uint8Array][]; removed: string[] }
	/** `want`: pages on screen and the hash the client already shows for each */
	| { id: number; kind: 'compile'; main: string; devtools: DevtoolsOptions; want: [page: number, hash: string | null][] }
	/** render pages of the last successful compile */
	| { id: number; kind: 'svg'; pages: number[] }
	| { id: number; kind: 'pdf'; main: string }
	| { id: number; kind: 'jump'; page: number; x: number; y: number }
	| { id: number; kind: 'cursor'; path: string; offset: number }
	| { id: number; kind: 'complete'; path: string; offset: number; explicit: boolean }
	| { id: number; kind: 'tooltip'; path: string; offset: number }
	| { id: number; kind: 'inspect'; page: number; x: number; y: number };

export type WorkerResponse =
	| { id: number; ok: true; result: unknown }
	/** `fatal`: the wasm instance is unusable and the worker has to be replaced */
	| { id: number; ok: false; error: string; fatal: boolean };
