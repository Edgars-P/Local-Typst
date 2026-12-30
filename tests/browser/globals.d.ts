// what page.js puts on `window`
declare const app: any;
declare const disk: { write(path: string, text: string): Promise<void>; read(path: string): Promise<string | null> };
declare function sleep(ms: number): Promise<void>;
declare function settle(quiet?: number): Promise<void>;
declare function openProject(files: Record<string, string>): Promise<void>;
declare function view(): any;
declare function text(): string;
declare function insert(at: number, insert: string, to?: number): void;
declare function scroller(): HTMLElement;
declare function messages(): string[];
declare function problems(): Promise<string[]>;
