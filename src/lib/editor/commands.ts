import { EditorSelection, type ChangeSpec } from '@codemirror/state';
import type { EditorView } from '@codemirror/view';
import { toggleComment } from '@codemirror/commands';

function wrap(view: EditorView, before: string, after = before) {
	const tr = view.state.changeByRange((range) => {
		const text = view.state.sliceDoc(range.from, range.to);
		// unwrap if already wrapped
		const pre = view.state.sliceDoc(range.from - before.length, range.from);
		const post = view.state.sliceDoc(range.to, range.to + after.length);
		if (pre === before && post === after) {
			return {
				changes: [
					{ from: range.from - before.length, to: range.from },
					{ from: range.to, to: range.to + after.length },
				],
				range: EditorSelection.range(range.from - before.length, range.to - before.length),
			};
		}
		return {
			changes: { from: range.from, to: range.to, insert: before + text + after },
			range: EditorSelection.range(range.from + before.length, range.to + before.length),
		};
	});
	view.dispatch(view.state.update(tr, { scrollIntoView: true, userEvent: 'input' }));
	view.focus();
	return true;
}

function linePrefix(view: EditorView, prefix: string | ((i: number) => string)) {
	const changes: ChangeSpec[] = [];
	const seen = new Set<number>();
	let i = 0;
	for (const r of view.state.selection.ranges) {
		for (let pos = r.from; pos <= r.to; ) {
			const line = view.state.doc.lineAt(pos);
			if (!seen.has(line.number)) {
				seen.add(line.number);
				const p = typeof prefix === 'string' ? prefix : prefix(i++);
				if (line.text.startsWith(p)) changes.push({ from: line.from, to: line.from + p.length });
				else changes.push({ from: line.from, insert: p });
			}
			pos = line.to + 1;
		}
	}
	view.dispatch({ changes, userEvent: 'input' });
	view.focus();
	return true;
}

function insert(view: EditorView, text: string, cursorOffset = text.length) {
	const r = view.state.selection.main;
	view.dispatch({
		changes: { from: r.from, to: r.to, insert: text },
		selection: { anchor: r.from + cursorOffset },
		userEvent: 'input',
	});
	view.focus();
	return true;
}

export const editorCommands: Record<string, (v: EditorView) => boolean> = {
	bold: (v) => wrap(v, '*'),
	italic: (v) => wrap(v, '_'),
	underline: (v) => wrap(v, '#underline[', ']'),
	strike: (v) => wrap(v, '#strike[', ']'),
	heading: (v) => linePrefix(v, '= '),
	bullet: (v) => linePrefix(v, '- '),
	numbered: (v) => linePrefix(v, '+ '),
	math: (v) => wrap(v, '$'),
	raw: (v) => wrap(v, '`'),
	ref: (v) => insert(v, '@'),
	label: (v) => insert(v, '<>', 1),
	comment: (v) => toggleComment(v),
	image: (v) => insert(v, '#image("")', 8),
	table: (v) => insert(v, '#table(\n  columns: 2,\n  [A], [B],\n  [C], [D],\n)\n'),
	figure: (v) => insert(v, '#figure(\n  image(""),\n  caption: [],\n)\n', 18),
	pagebreak: (v) => insert(v, '#pagebreak()\n'),
};
