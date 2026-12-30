/**
 * Incremental, interruptible wrapper around `codemirror-lang-typst`'s parser.
 *
 * `TypstLezerParser` parses its whole input in a single `advance()` call and can't
 * reuse fragments, so every keystroke in a long document re-parsed all of it on the
 * UI thread. Here the document is split into chunks that start at the first token of a
 * line, outside of any construct. The parser is always in the same state there, so:
 *
 *  - chunks that an edit didn't touch are reused as they are (trees are relative);
 *  - new text is parsed in small windows, with a chance to yield between them.
 *
 * Constructs that span paragraphs (`#[ … ]`, raw blocks, comments) sit inside one
 * top-level node and so never contain a chunk boundary; the window simply grows
 * until it covers them.
 *
 * List nesting depends on the column, so a chunk is parsed together with the indentation
 * in front of it, and only reused while that indentation is unchanged.
 */
import { NodeType, Parser, Tree, type Input, type PartialParse, type TreeCursor, type TreeFragment } from '@lezer/common';
import type { TypstLezerParser } from 'codemirror-lang-typst/lezer';

interface Chunks {
	starts: number[];
	trees: Tree[];
	/** width of the whitespace between the line start and each chunk */
	indents: number[];
	/** parsing was stopped early, so the last chunk may be cut short */
	open: boolean;
}

const WINDOW = 4096;
const TRIVIA = new Set(['Shebang', 'LineComment', 'BlockComment', 'Space', 'Parbreak']);

/** chunk layout of the trees we produced, for reuse by later parses */
const layouts = new WeakMap<Tree, Chunks>();

/** copy the node under the cursor (and its children) in Lezer's postfix buffer format */
function writeNode(c: TreeCursor, base: number, buffer: number[]) {
	const start = buffer.length;
	const { type, from, to } = c;
	if (c.firstChild()) {
		do writeNode(c, base, buffer);
		while (c.nextSibling());
		c.parent();
	}
	buffer.push(type.id, from - base, to - base, buffer.length - start + 4);
}

class IncrementalParse implements PartialParse {
	stoppedAt: number | null = null;
	parsedPos = 0;
	private starts: number[] = [];
	private trees: Tree[] = [];
	private indents: number[] = [];
	private window = 0;
	/** indentation in front of `parsedPos` */
	private nextIndent: number | null = 0;

	constructor(
		private base: TypstLezerParser,
		private topType: NodeType,
		private input: Input,
		private fragments: readonly TreeFragment[],
	) {}

	stopAt(pos: number) {
		if (this.stoppedAt != null && this.stoppedAt < pos) throw new RangeError("Can't move stoppedAt forward");
		this.stoppedAt = pos;
	}

	advance(): Tree | null {
		const end = Math.min(this.stoppedAt ?? this.input.length, this.input.length);
		if (this.parsedPos < end && !this.reuse(end)) this.parseWindow(end);
		return this.parsedPos >= end ? this.finish() : null;
	}

	private push(tree: Tree, indent: number) {
		this.indents.push(indent);
		this.starts.push(this.parsedPos);
		this.trees.push(tree);
		this.parsedPos += tree.length;
	}

	/** take over as many unchanged chunks as possible from the current position */
	private reuse(end: number): boolean {
		const at = this.parsedPos;
		for (const f of this.fragments) {
			if (f.from > at || f.to <= at) continue;
			const old = layouts.get(f.tree);
			if (!old) continue;
			let i = indexOf(old.starts, at + f.offset);
			if (i < 0 || at - old.indents[i] < f.from) continue;
			const n = old.trees.length;
			const oldTo = f.to + f.offset;
			for (; i < n; i++) {
				const len = old.trees[i].length;
				if (this.parsedPos + len > end) break;
				if (i + 1 < n) {
					// where a chunk ends depends on the token after it (e.g. a trailing `else`),
					// so the following chunk has to be unchanged as well
					if (old.starts[i + 1] + old.trees[i + 1].length > oldTo || (old.open && i + 2 === n)) break;
				} else if (old.open || old.starts[i] + len > oldTo || this.parsedPos + len !== this.input.length) break;
				this.push(old.trees[i], old.indents[i]);
			}
			if (this.parsedPos > at) {
				this.nextIndent = null;
				return true;
			}
		}
		return false;
	}

	private parseWindow(end: number) {
		const from = this.parsedPos;
		this.window ||= WINDOW + this.previousLength(from);
		const to = Math.min(end, from + this.window);
		const indent = this.nextIndent ?? this.indentAt(from);
		const text = this.input.read(from - indent, to);
		const cursor = this.base.parse(text).cursor();

		const bounds = [indent];
		const indents = [indent];
		const buffers: number[][] = [[]];
		let brackets = 0; // unmatched `[` in plain markup carry over paragraph breaks
		let lineStart = false;
		if (cursor.firstChild()) {
			do {
				const { name, from: at } = cursor;
				if (cursor.to <= indent && indent) continue; // belongs to the chunk before
				if (name === 'Parbreak' || name === 'Space') lineStart ||= text.slice(at, cursor.to).includes('\n');
				else if (!TRIVIA.has(name)) {
					if (lineStart && !brackets && at > bounds[bounds.length - 1] && !text.startsWith('#!', at)) {
						const width = at - text.lastIndexOf('\n', at - 1) - 1;
						if (!text.slice(at - width, at).trim()) {
							bounds.push(at);
							indents.push(width);
							buffers.push([]);
						}
					}
					lineStart = false;
					if (name === 'Text' && cursor.to === at + 1) {
						if (text[at] === '[') brackets++;
						else if (text[at] === ']' && brackets) brackets--;
					}
				}
				writeNode(cursor, bounds[bounds.length - 1], buffers[buffers.length - 1]);
			} while (cursor.nextSibling());
		}

		// The cut-off at the window's end can affect the last chunk, and the first token
		// of the last chunk decides where the one before it ends: keep neither.
		const complete = to >= end;
		const count = complete ? bounds.length : bounds.length - 2;
		if (count <= 0) {
			// a long construct: one more try before settling for everything at once
			this.window = this.window < WINDOW * 4 ? WINDOW * 8 : end;
			return;
		}
		this.window = 0;
		this.nextIndent = complete ? 0 : indents[count];
		for (let i = 0; i < count; i++) {
			const length = (i + 1 < bounds.length ? bounds[i + 1] : text.length) - bounds[i];
			const t = Tree.build({ buffer: buffers[i], nodeSet: this.base.nodeSet, topID: this.topType.id, length });
			this.push(new Tree(NodeType.none, t.children, t.positions, length), indents[i]);
		}
	}

	private indentAt(pos: number): number {
		const before = this.input.read(Math.max(0, pos - 1000), pos);
		const width = before.length - before.lastIndexOf('\n') - 1;
		return pos > 0 && !before.slice(before.length - width).trim() ? width : 0;
	}

	/** length of the chunk that used to start here; its replacement is probably similar */
	private previousLength(at: number): number {
		for (const f of this.fragments) {
			if (f.from > at || f.to < at) continue;
			const old = layouts.get(f.tree);
			const i = old ? indexOf(old.starts, at + f.offset) : -1;
			if (i >= 0) return old!.trees[i].length;
		}
		return 0;
	}

	private finish(): Tree {
		const tree = new Tree(this.topType, this.trees, this.starts, this.parsedPos).balance();
		layouts.set(tree, { starts: this.starts, trees: this.trees, indents: this.indents, open: this.parsedPos < this.input.length });
		return tree;
	}
}

function indexOf(sorted: number[], value: number): number {
	let lo = 0;
	let hi = sorted.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >> 1;
		if (sorted[mid] === value) return mid;
		if (sorted[mid] < value) lo = mid + 1;
		else hi = mid - 1;
	}
	return -1;
}

export class IncrementalTypstParser extends Parser {
	private topType: NodeType;

	constructor(private base: TypstLezerParser) {
		super();
		this.topType = base.nodeSet.types.find((t) => t.isTop)!;
	}

	createParse(input: Input, fragments: readonly TreeFragment[], ranges: readonly { from: number; to: number }[]): PartialParse {
		if (ranges.length !== 1 || ranges[0].from !== 0 || ranges[0].to !== input.length) return this.base.createParse(input, fragments, ranges);
		return new IncrementalParse(this.base, this.topType, input, fragments);
	}
}
