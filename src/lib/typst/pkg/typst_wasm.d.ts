/* tslint:disable */
/* eslint-disable */

export class Compiler {
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Add one of the default fonts (survives `clear_fonts`). Returns the number of faces added.
     */
    add_base_font(data: Uint8Array): number;
    /**
     * Add font data (ttf/otf/ttc). Returns the number of faces added.
     */
    add_font(data: Uint8Array): number;
    /**
     * IDE autocompletion. Returns JSON { from (utf16), items: [{label, apply, detail, kind}] } or null.
     */
    autocomplete(path: string, utf16: number, explicit: boolean): string;
    clear_fonts(): void;
    /**
     * Compile `main`. Returns JSON: { ok, diagnostics, pages: [{w,h}], meta }
     * `meta` holds the values of `metadata` elements labelled `meta_label`.
     */
    compile(main: string, meta_label?: string | null): string;
    /**
     * Age the memoization cache, dropping results that went unused for `max_age`
     * compilations (0 clears it). Without this the cache grows with every edit, which
     * leaks memory and makes each lookup, and so each compilation, slower.
     */
    evict(max_age: number): void;
    font_families(): string[];
    /**
     * Layout inspector: everything under (x, y) on `page`, outermost first. JSON array.
     */
    inspect(page: number, x: number, y: number): string;
    /**
     * Click at (x, y) pt on page (0-based) -> JSON jump target or null.
     */
    jump_from_click(page: number, x: number, y: number): string;
    /**
     * Cursor (UTF-16 offset) in `path` -> JSON [[page, x, y, height]] caret positions in the
     * document. Glyph-precise: uses each glyph's span offset, not just the text node start.
     */
    jump_from_cursor(path: string, utf16: number): string;
    /**
     * Map a project file ("/dir/file.typ").
     */
    map_file(path: string, data: Uint8Array): void;
    /**
     * `fetch_package(namespace, name, version) -> Uint8Array | null` (synchronous)
     */
    constructor(fetch_package?: Function | null);
    page_count(): number;
    /**
     * Hash of a page's frame, to skip re-rendering unchanged pages.
     */
    page_hash(page: number): string | undefined;
    pdf(): Uint8Array;
    /**
     * Make sure that `bytes` of contiguous memory are free. The allocator grows the WASM
     * memory in tiny steps, each of which is slow: a compilation that has to grow it that
     * way takes several times longer than one that finds the memory ready.
     */
    reserve(bytes: number): void;
    reset_files(): void;
    /**
     * SVG of one page (0-based) of the last successful compilation.
     */
    svg(page: number): string | undefined;
    /**
     * Hover tooltip (plain text) at a UTF-16 offset.
     */
    tooltip(path: string, utf16: number): string | undefined;
    unmap_file(path: string): void;
}

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_compiler_free: (a: number, b: number) => void;
    readonly compiler_add_base_font: (a: number, b: number, c: number) => number;
    readonly compiler_add_font: (a: number, b: number, c: number) => number;
    readonly compiler_autocomplete: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly compiler_clear_fonts: (a: number) => void;
    readonly compiler_compile: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly compiler_evict: (a: number, b: number) => void;
    readonly compiler_font_families: (a: number, b: number) => void;
    readonly compiler_inspect: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compiler_jump_from_click: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compiler_jump_from_cursor: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compiler_map_file: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compiler_new: (a: number) => number;
    readonly compiler_page_count: (a: number) => number;
    readonly compiler_page_hash: (a: number, b: number, c: number) => void;
    readonly compiler_pdf: (a: number, b: number) => void;
    readonly compiler_reserve: (a: number, b: number) => void;
    readonly compiler_reset_files: (a: number) => void;
    readonly compiler_svg: (a: number, b: number, c: number) => void;
    readonly compiler_tooltip: (a: number, b: number, c: number, d: number, e: number) => void;
    readonly compiler_unmap_file: (a: number, b: number, c: number) => void;
    readonly __wbindgen_export: (a: number) => void;
    readonly __wbindgen_export2: (a: number, b: number) => number;
    readonly __wbindgen_add_to_stack_pointer: (a: number) => number;
    readonly __wbindgen_export3: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_export4: (a: number, b: number, c: number) => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
