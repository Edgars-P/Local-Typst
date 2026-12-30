import { describe, expect, test } from 'vitest';
import { TreeFragment, type ChangedRange, type Tree } from '@lezer/common';
import { EditorState } from '@codemirror/state';
import { Language, LanguageSupport, defineLanguageFacet, ensureSyntaxTree } from '@codemirror/language';
import { history, redo, undo } from '@codemirror/commands';
import { TypstLezerParser } from 'codemirror-lang-typst/lezer';
import { IncrementalTypstParser } from '$lib/editor/incremental-parser';

const base = new TypstLezerParser();
const parser = new IncrementalTypstParser(base);

/** every node with its position and nesting */
function flat(tree: Tree): string {
	const out: string[] = [];
	tree.iterate({ enter: (n) => void out.push(`${n.name}${n.from}-${n.to}`), leave: () => void out.push(')') });
	return out.join(' ');
}

function random(seed: number) {
	let r = seed * 7919 + 13;
	return (n: number) => (r = (r * 48271) % 2147483647) % n;
}

const PIECES = [
	'\n\n', '\n\n', '\n', ' ', '\t', '  ', 'word ', '[', ']', '(', ')', '{', '}', '$', '`', '```', '*', '_', '/*', '*/', '//', '// c\n',
	'= H\n\n', '- a\n  - b\n\n', '  - c\n', '\n\n  - z\n\n', '#let x = 1\n\n', '#if a [b]\n\n', 'else [c]\n\n',
	'#if a [b]\n\n// c\n\n/* d */\n\nelse [c]\n\n', '#f(a, b)[x\n\ny]', '#show: x => [', '#{ let a = 1\n\n a }', '#!x\n', '<l>', '@r ',
	'+ x\n\n   y\n', '/ T: d\n\n', '$ a/b $\n\n', '\\', '.foo()', '#', 'é😀', '#x\n\n.at(1)', '1. a\n\n',
];

function randomDoc(rnd: (n: number) => number) {
	let text = '';
	const variety = 1 + rnd(4);
	for (let i = 30 + rnd(400); i > 0; i--) text += rnd(variety) ? 'lorem ipsum' + (rnd(4) ? ' ' : '\n\n') : PIECES[rnd(PIECES.length)];
	return text;
}

const change = (from: number, to: number, length: number): ChangedRange[] => [{ fromA: from, toA: to, fromB: from, toB: from + length }];

describe('matches a full parse', () => {
	test.each([1, 2, 3, 4])('after random edits and partial parses (seed %i)', (seed) => {
		const rnd = random(seed);
		for (let doc = 0; doc < 60; doc++) {
			let text = randomDoc(rnd);
			let fragments = TreeFragment.addTree(parser.parse(text));
			for (let edit = 0; edit < 12; edit++) {
				const from = rnd(text.length + 1);
				const to = Math.min(text.length, from + (rnd(2) ? 0 : rnd(30)));
				const insert = rnd(4) ? PIECES[rnd(PIECES.length)] : '';
				text = text.slice(0, from) + insert + text.slice(to);
				fragments = TreeFragment.applyChanges(fragments, change(from, to, insert.length));
				if (!rnd(5)) {
					const partial = parser.startParse(text, fragments);
					partial.stopAt(rnd(text.length + 1));
					let tree: Tree | null = null;
					while (!tree) tree = partial.advance();
					fragments = TreeFragment.addTree(tree, fragments, true);
				}
				const tree = parser.parse(text, fragments);
				fragments = TreeFragment.addTree(tree, fragments);
				if (flat(tree) !== flat(base.parse(text))) expect.fail(`doc ${doc}, edit ${edit}, inserted ${JSON.stringify(insert)} at ${from} in:\n${JSON.stringify(text)}`);
			}
		}
	});

	test.each([1, 2])('in an editor with undo, multiple cursors and pastes (seed %i)', (seed) => {
		const rnd = random(seed);
		const language = new LanguageSupport(new Language(defineLanguageFacet(), parser, [], 'typst'));
		for (let doc = 0; doc < 40; doc++) {
			let state = EditorState.create({ doc: randomDoc(rnd), extensions: [language, history(), EditorState.allowMultipleSelections.of(true)] });
			const dispatch = (tr: { state: EditorState }) => void (state = tr.state);
			for (let edit = 0; edit < 12; edit++) {
				const length = state.doc.length;
				const at = rnd(length + 1);
				const kind = rnd(8);
				if (kind === 0) undo({ state, dispatch });
				else if (kind === 1) redo({ state, dispatch });
				else if (kind === 2) {
					const changes = [];
					for (let p = rnd(50); p < length; p += 1 + rnd(400)) changes.push({ from: p, insert: PIECES[rnd(PIECES.length)] });
					state = state.update({ changes }).state;
				} else if (kind === 3) state = state.update({ changes: { from: at, insert: state.doc.slice(rnd(at + 1), at) } }).state;
				else state = state.update({ changes: { from: at, to: Math.min(length, at + rnd(10)), insert: PIECES[rnd(PIECES.length)] } }).state;
				if (!rnd(3)) ensureSyntaxTree(state, rnd(state.doc.length + 1), 0.01);
				const tree = ensureSyntaxTree(state, state.doc.length, 1e9)!;
				const text = state.doc.toString();
				expect(tree.length).toBe(text.length);
				if (flat(tree) !== flat(base.parse(text))) expect.fail(`doc ${doc}, edit ${edit}:\n${JSON.stringify(text)}`);
			}
		}
	});

	test('when a construct after a blank line joins the one before', () => {
		const before = '#if a [b]\n\nx [c]\n\nlast paragraph\n';
		const after = before.replace('x [c]', 'else [c]');
		const fragments = TreeFragment.applyChanges(TreeFragment.addTree(parser.parse(before)), change(11, 12, 4));
		expect(flat(parser.parse(after, fragments))).toBe(flat(base.parse(after)));
	});
});

describe('an edit re-parses only its surroundings', () => {
	const words = 'lorem ipsum dolor sit amet consectetur '.repeat(8);
	test.each([
		['paragraphs', `${words}\n\n`],
		['indented paragraphs', `  ${words}\n\n`],
		['lines without blank ones', `${words}\n`],
	])('%s', (_, piece) => {
		const text = piece.repeat(600);
		const tree = parser.parse(text);
		const at = piece.length * 300 + 20;
		const edited = text.slice(0, at) + 'x' + text.slice(at);
		const fragments = TreeFragment.applyChanges(TreeFragment.addTree(tree), change(at, at, 1));
		// count what reaches the underlying parser instead of measuring time
		let parsed = 0;
		const original = base.parse;
		base.parse = function (input, ...rest) {
			parsed += (input as string).length;
			return original.call(this, input, ...rest);
		};
		try {
			expect(parser.parse(edited, fragments).length).toBe(edited.length);
		} finally {
			base.parse = original;
		}
		expect(parsed).toBeGreaterThan(0);
		expect(parsed).toBeLessThan(20_000);
	});
});
