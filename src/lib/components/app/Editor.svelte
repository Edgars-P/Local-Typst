<script lang="ts">
	import { onMount } from 'svelte';
	import { EditorState, Compartment, type Extension } from '@codemirror/state';
	import {
		EditorView,
		keymap,
		lineNumbers,
		highlightActiveLine,
		highlightActiveLineGutter,
		drawSelection,
		dropCursor,
		rectangularSelection,
		crosshairCursor,
		highlightSpecialChars,
		hoverTooltip,
	} from '@codemirror/view';
	import { defaultKeymap, history, historyKeymap, indentWithTab, undo, redo } from '@codemirror/commands';
	import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
	import { closeBrackets, closeBracketsKeymap, completionKeymap } from '@codemirror/autocomplete';
	import { bracketMatching, foldGutter, foldKeymap, indentOnInput, syntaxHighlighting, indentUnit } from '@codemirror/language';
	import { lintGutter, setDiagnostics, type Diagnostic as CmDiagnostic } from '@codemirror/lint';
	import { typst, typstHighlightStyle, typstHighlightStyleDark } from '$lib/editor/typst-lang';
	import { editorCommands } from '$lib/editor/commands';
	import { app } from '$lib/state/app.svelte';
	import { ext } from '$lib/fs/project';

	let { path }: { path: string } = $props();

	let host: HTMLDivElement;
	let view: EditorView;
	const states = new Map<string, EditorState>();
	let currentPath: string | null = null;
	let applyingExternal = false;

	const theme = new Compartment();
	const wrap = new Compartment();
	const fontSize = new Compartment();
	const highlight = new Compartment();

	function baseTheme(dark: boolean) {
		return EditorView.theme(
			{
				'&': { height: '100%', backgroundColor: 'var(--background)', color: 'var(--foreground)' },
				'.cm-scroller': { fontFamily: 'var(--font-mono)', lineHeight: '1.6' },
				'.cm-gutters': {
					backgroundColor: 'var(--background)',
					color: 'color-mix(in oklch, var(--muted-foreground), transparent 30%)',
					border: 'none',
				},
				'.cm-lineNumbers .cm-gutterElement': { padding: '0 10px 0 14px', minWidth: '40px' },
				'.cm-activeLine': { backgroundColor: dark ? '#ffffff07' : '#5a3c1e08', boxShadow: 'inset 2px 0 0 color-mix(in oklch, var(--brand) 55%, transparent)' },
				'.cm-activeLineGutter': { backgroundColor: 'transparent', color: 'var(--foreground)' },
				'.cm-content': { padding: '8px 0 40vh' },
				'.cm-cursor': { borderLeftColor: 'var(--brand)', borderLeftWidth: '2px' },
				'&.cm-focused .cm-selectionBackground, .cm-selectionBackground': {
					backgroundColor: 'color-mix(in oklch, var(--brand) 22%, transparent) !important',
				},
				'.cm-tooltip': {
					backgroundColor: 'var(--popover)',
					color: 'var(--popover-foreground)',
					border: '1px solid var(--border)',
					borderRadius: '6px',
					overflow: 'hidden',
				},
				'.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--accent)', color: 'var(--accent-foreground)' },
				'.cm-doc-tooltip': { padding: '4px 8px', maxWidth: '480px', maxHeight: '240px', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: '12px' },
				'.cm-panels': { backgroundColor: 'var(--sidebar)', color: 'var(--foreground)', borderColor: 'var(--border)' },
				'.cm-searchMatch': { backgroundColor: '#facc1540' },
				'.cm-lintRange-error': { backgroundImage: 'none', textDecoration: 'underline wavy #e11d48', textUnderlineOffset: '3px' },
				'.cm-lintRange-warning': { backgroundImage: 'none', textDecoration: 'underline wavy #d97706', textUnderlineOffset: '3px' },
				'.cm-foldGutter .cm-gutterElement': { padding: '0 4px', opacity: '0.5' },
			},
			{ dark },
		);
	}

	function languageFor(p: string): Extension {
		return ext(p) === 'typ' ? typst() : [];
	}

	/** values and documentation from the compiler */
	const docTooltip = hoverTooltip(async (view, pos) => {
		const word = view.state.wordAt(pos);
		if (!word || !currentPath) return null;
		const { doc } = view.state;
		const text = await app.tooltip(currentPath, pos);
		if (!text || view.state.doc !== doc) return null;
		return {
			pos: word.from,
			end: word.to,
			above: true,
			create() {
				const dom = document.createElement('div');
				dom.className = 'cm-doc-tooltip';
				dom.textContent = text;
				return { dom };
			},
		};
	});

	function makeState(p: string, text: string): EditorState {
		return EditorState.create({
			doc: text,
			extensions: [
				lineNumbers(),
				foldGutter(),
				lintGutter(),
				highlightActiveLineGutter(),
				highlightSpecialChars(),
				history(),
				drawSelection(),
				dropCursor(),
				EditorState.allowMultipleSelections.of(true),
				indentOnInput(),
				indentUnit.of('  '),
				bracketMatching(),
				closeBrackets(),
				rectangularSelection(),
				crosshairCursor(),
				highlightActiveLine(),
				highlightSelectionMatches(),
				keymap.of([
					{ key: 'Mod-s', run: () => (app.save(currentPath), true), preventDefault: true },
					{ key: 'Mod-b', run: editorCommands.bold },
					{ key: 'Mod-i', run: editorCommands.italic },
					{ key: 'Mod-u', run: editorCommands.underline },
					...closeBracketsKeymap,
					...defaultKeymap,
					...searchKeymap,
					...historyKeymap,
					...foldKeymap,
					...completionKeymap,
					indentWithTab,
				]),
				languageFor(p),
				docTooltip,
				highlight.of(syntaxHighlighting(app.settings.dark ? typstHighlightStyleDark : typstHighlightStyle)),
				theme.of(baseTheme(app.settings.dark)),
				wrap.of(app.settings.lineWrap ? EditorView.lineWrapping : []),
				fontSize.of(EditorView.theme({ '&': { fontSize: app.settings.fontSize + 'px' } })),
				EditorView.updateListener.of((u) => {
					if (u.docChanged && !applyingExternal && currentPath) app.edit(currentPath, u.state.doc);
					if (u.selectionSet || u.docChanged) {
						const main = u.state.selection.main;
						const head = main.head;
						const line = u.state.doc.lineAt(head);
						app.cursor = { line: line.number, col: head - line.from + 1, offset: head, typed: u.docChanged, range: !main.empty };
					}
				}),
			],
		});
	}

	function switchTo(p: string) {
		if (currentPath === p) return;
		if (currentPath) states.set(currentPath, view.state);
		currentPath = p;
		let st = states.get(p);
		const text = app.buffers.get(p) ?? '';
		if (!st || st.doc.toString() !== text) st = makeState(p, text);
		view.setState(st);
		reconfigure();
		shownDiagnostics = -1; // the stored state may carry outdated ones
		pushDiagnostics();
	}

	function reconfigure() {
		view.dispatch({
			effects: [
				theme.reconfigure(baseTheme(app.settings.dark)),
				highlight.reconfigure(syntaxHighlighting(app.settings.dark ? typstHighlightStyleDark : typstHighlightStyle)),
				wrap.reconfigure(app.settings.lineWrap ? EditorView.lineWrapping : []),
				fontSize.reconfigure(EditorView.theme({ '&': { fontSize: app.settings.fontSize + 'px' } })),
			],
		});
	}

	function pos(line: number, col: number) {
		const doc = view.state.doc;
		const l = doc.line(Math.min(Math.max(line + 1, 1), doc.lines));
		return Math.min(l.from + col, l.to);
	}

	/**
	 * Play a short expanding/fading circle centred on document position `at`,
	 * to show where the cursor landed after a jump. Waits for any pending
	 * scroll (scrollIntoView effects are applied during the next measure
	 * cycle) to settle before reading coordinates.
	 */
	let rippleToken = 0;
	function ripple(at: number) {
		const token = ++rippleToken;
		const v = view;
		const show = () => {
			if (token !== rippleToken || v !== view) return;
			v.requestMeasure({
				read(view) {
					const c = view.coordsAtPos(at, 1) ?? view.coordsAtPos(at, -1);
					if (!c) return null;
					const box = view.scrollDOM.getBoundingClientRect();
					return {
						x: c.left - box.left + view.scrollDOM.scrollLeft,
						y: (c.top + c.bottom) / 2 - box.top + view.scrollDOM.scrollTop,
					};
				},
				write(p, view) {
					if (!p || token !== rippleToken) return;
					const size = 28;
					const el = document.createElement('div');
					el.className = 'cm-reveal-ripple';
					el.setAttribute('aria-hidden', 'true');
					Object.assign(el.style, {
						position: 'absolute',
						left: `${p.x - size / 2}px`,
						top: `${p.y - size / 2}px`,
						width: `${size}px`,
						height: `${size}px`,
						borderRadius: '50%',
						pointerEvents: 'none',
						zIndex: '150',
						background: 'radial-gradient(circle, color-mix(in oklch, var(--brand) 40%, transparent) 0%, color-mix(in oklch, var(--brand) 20%, transparent) 55%, transparent 70%)',
						boxShadow: '0 0 0 2px color-mix(in oklch, var(--brand) 70%, transparent)',
					} satisfies Partial<CSSStyleDeclaration>);
					view.scrollDOM.appendChild(el);
					const anim = el.animate(
						[
							{ transform: 'scale(0.15)', opacity: 1 },
							{ transform: 'scale(1)', opacity: 0.7, offset: 0.55 },
							{ transform: 'scale(1.35)', opacity: 0 },
						],
						{ duration: 500, easing: 'cubic-bezier(0.2, 0.7, 0.3, 1)' },
					);
					const done = () => el.remove();
					anim.onfinish = done;
					anim.oncancel = done;
					setTimeout(done, 1000); // safety net (e.g. animations disabled)
				},
			});
		};
		// Two frames: first lets the scroll from the reveal transaction run,
		// second lets smooth/late layout (line wrapping, fonts) settle.
		requestAnimationFrame(() => requestAnimationFrame(show));
	}

	let shownDiagnostics = 0;
	function pushDiagnostics() {
		if (!view || !currentPath) return;
		const diags: CmDiagnostic[] = [];
		for (const d of app.diagnostics) {
			if (d.path !== currentPath || d.package) continue;
			const m = /^(\d+):(\d+)-(\d+):(\d+)$/.exec(d.range);
			if (!m) continue;
			const [sl, sc, el, ec] = m.slice(1).map(Number);
			const from = pos(sl, sc);
			const to = Math.max(from, pos(el, ec));
			diags.push({
				from,
				to,
				severity: d.severity === 'error' ? 'error' : 'warning',
				message: d.message + (d.hints?.length ? '\n' + d.hints.map((h) => 'hint: ' + h).join('\n') : ''),
			});
		}
		if (!diags.length && !shownDiagnostics) return;
		shownDiagnostics = diags.length;
		view.dispatch(setDiagnostics(view.state, diags));
	}

	onMount(() => {
		view = new EditorView({ parent: host });
		app.editor = {
			replaceDoc(p, text) {
				if (p === currentPath) {
					applyingExternal = true;
					view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
					applyingExternal = false;
				} else {
					states.delete(p);
				}
			},
			dropDoc(p) {
				states.delete(p);
			},
			reveal(p, line, col, endLine, endCol) {
				if (p !== currentPath) switchTo(p);
				const from = pos(line, col);
				const to = endLine !== undefined ? pos(endLine, endCol ?? 0) : from;
				view.dispatch({ selection: { anchor: from, head: to }, effects: EditorView.scrollIntoView(from, { y: 'center' }) });
				view.focus();
				ripple(from);
			},
			focus: () => view.focus(),
			run(cmd) {
				if (cmd === 'undo') undo(view);
				else if (cmd === 'redo') redo(view);
				else if (cmd === 'find') openSearchPanel(view);
				else editorCommands[cmd]?.(view);
			},
		};
		switchTo(path);
		return () => {
			view.destroy();
			app.editor = null;
		};
	});

	$effect(() => {
		const p = path;
		if (view) switchTo(p);
	});
	$effect(() => {
		void app.settings.dark;
		void app.settings.lineWrap;
		void app.settings.fontSize;
		if (view) reconfigure();
	});
	$effect(() => {
		void app.diagnostics;
		pushDiagnostics();
	});
</script>

<div bind:this={host} class="h-full min-h-0 overflow-hidden"></div>
