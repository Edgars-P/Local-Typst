/**
 * Typst language support for CodeMirror 6.
 *
 * Parsing is done by `codemirror-lang-typst`'s native Lezer parser (a
 * mode-aware port of Typst 0.15's `typst-syntax` parser, using the official
 * node names). We use its `/lezer` entry, which needs no WASM, and assemble
 * our own `LanguageSupport` instead of calling `typst_lezer()` because:
 *
 *  - `typst_lezer()` installs a `linter()`, which would overwrite the compiler
 *    diagnostics we push with `setDiagnostics` (both share one lint state);
 *  - it bundles its own highlight styles, while the editor swaps light/dark
 *    styles through a compartment;
 *  - we want an optional external (e.g. compiler/LSP-backed) completion
 *    source that takes priority over the static one.
 */
import { autocompletion, type CompletionContext, type CompletionResult, type CompletionSource } from '@codemirror/autocomplete';
import { HighlightStyle, Language, LanguageSupport, defineLanguageFacet, languageDataProp } from '@codemirror/language';
import { Tag, styleTags, tags as t } from '@lezer/highlight';
import {
	TypstLezerParser,
	typstCompletionSource,
	typstLezerFoldService,
	typstLezerFolding,
	typstLezerHighlighting,
	typstLezerIndentService,
	typstLezerIndentation,
	typstLezerListKeymap,
	typstTags,
} from 'codemirror-lang-typst/lezer';
import { IncrementalTypstParser } from './incremental-parser';

// ---------------------------------------------------------------------------
// Extra highlighting: colour everything inside an equation as math.
// ---------------------------------------------------------------------------

/** Tag applied (inherited) to all content of a `$...$` equation. */
export const mathTag = Tag.define();

const mathHighlighting = styleTags({ 'Equation/...': mathTag });

// ---------------------------------------------------------------------------
// Completion
// ---------------------------------------------------------------------------

type ExternalCompletion = (ctx: CompletionContext) => Promise<CompletionResult | null>;
let externalCompletion: ExternalCompletion | null = null;

/**
 * Register an async completion source (e.g. backed by the Typst compiler).
 * When set it takes priority; on `null` or error the static source is used.
 */
export function setExternalCompletion(fn: ExternalCompletion | null) {
	externalCompletion = fn;
}

/**
 * Static completion source: Typst 0.15 built-ins (with parameter names and
 * values), symbols, document-local bindings in scope, and labels for `@refs`.
 */
export const typstCompletions: CompletionSource = typstCompletionSource;

const combinedCompletions: CompletionSource = async (ctx) => {
	if (externalCompletion) {
		try {
			const r = await externalCompletion(ctx);
			if (r) return r;
		} catch (e) {
			console.warn('[typst] external completion failed', e);
		}
		if (ctx.aborted) return null;
	}
	return typstCompletions(ctx);
};

// ---------------------------------------------------------------------------
// Language
// ---------------------------------------------------------------------------

const typstData = defineLanguageFacet({
	commentTokens: { line: '//', block: { open: '/*', close: '*/' } },
	autocomplete: combinedCompletions,
	indentOnInput: /^\s*(?:[)\]}]|\|])$/,
});

const parser = new IncrementalTypstParser(
	new TypstLezerParser(
		languageDataProp.add((type) => (type.isTop ? typstData : undefined)),
		typstLezerHighlighting,
		mathHighlighting,
		typstLezerIndentation,
		typstLezerFolding,
	),
);

export const typstLanguage = new Language(typstData, parser, [], 'typst');

/** Full Typst language support: parser, indentation, folding, list Enter handling, completion. */
export function typst(): LanguageSupport {
	return new LanguageSupport(typstLanguage, [
		typstLezerIndentService,
		typstLezerFoldService,
		typstLezerListKeymap,
		autocompletion(),
	]);
}

// ---------------------------------------------------------------------------
// Highlight styles: "printer's inks" palette (plum, olive, burnt orange, slate)
// ---------------------------------------------------------------------------

const MONO = 'var(--font-mono, ui-monospace, monospace)';

export const typstHighlightStyle = HighlightStyle.define([
	{ tag: t.heading, color: '#9c3412', fontWeight: '600' },
	{ tag: t.strong, fontWeight: '600' },
	{ tag: t.emphasis, fontStyle: 'italic' },
	{ tag: t.comment, color: '#9a8f84', fontStyle: 'italic' },
	{ tag: [t.keyword, t.bool, t.null, t.atom], color: '#8a3b96' },
	{ tag: t.string, color: '#5b7a17' },
	{ tag: t.number, color: '#b5530e' },
	{ tag: [t.function(t.variableName), t.propertyName], color: '#2c5a87' },
	{ tag: [t.escape, t.labelName], color: '#96690a' },
	{ tag: t.link, color: '#2c5a87', textDecoration: 'underline' },
	{ tag: t.monospace, color: '#6e6156', fontFamily: MONO },
	{ tag: [typstTags.listMarker, typstTags.interpolated], color: '#c4441a' },
	// Math after `interpolated` so it wins for math identifiers.
	{ tag: [mathTag, typstTags.mathDelimiter], color: '#9d3a4f' },
	{ tag: t.invalid, color: '#c0262d', textDecoration: 'underline wavy' },
]);

export const typstHighlightStyleDark = HighlightStyle.define(
	[
		{ tag: t.heading, color: '#f0a070', fontWeight: '600' },
		{ tag: t.strong, fontWeight: '600' },
		{ tag: t.emphasis, fontStyle: 'italic' },
		{ tag: t.comment, color: '#8b8178', fontStyle: 'italic' },
		{ tag: [t.keyword, t.bool, t.null, t.atom], color: '#d29be0' },
		{ tag: t.string, color: '#b5cf73' },
		{ tag: t.number, color: '#f0a35e' },
		{ tag: [t.function(t.variableName), t.propertyName], color: '#8db7e3' },
		{ tag: [t.escape, t.labelName], color: '#e2bf62' },
		{ tag: t.link, color: '#8db7e3', textDecoration: 'underline' },
		{ tag: t.monospace, color: '#b3a79b', fontFamily: MONO },
		{ tag: [typstTags.listMarker, typstTags.interpolated], color: '#f08a5d' },
		{ tag: [mathTag, typstTags.mathDelimiter], color: '#e68aa0' },
		{ tag: t.invalid, color: '#ff8b80', textDecoration: 'underline wavy' },
	],
	{ themeType: 'dark' },
);
