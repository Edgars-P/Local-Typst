/** Something that can produce its text on demand, e.g. a CodeMirror `Text`. */
export interface TextSource {
	toString(): string;
}

/**
 * Text of the open files by path. The editor stores its (immutable) document on every
 * keystroke, which is free; the string is only built when somebody reads it.
 */
export class Buffers {
	private map = new Map<string, string | TextSource>();

	has(path: string) {
		return this.map.has(path);
	}
	get(path: string): string | undefined {
		const v = this.map.get(path);
		if (v === undefined || typeof v === 'string') return v;
		const text = v.toString();
		this.map.set(path, text);
		return text;
	}
	set(path: string, text: string | TextSource) {
		this.map.set(path, text);
	}
	delete(path: string) {
		this.map.delete(path);
	}
	clear() {
		this.map.clear();
	}
	paths() {
		return [...this.map.keys()];
	}
}
