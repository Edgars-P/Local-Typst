<script lang="ts">
	import { onDestroy, untrack } from 'svelte';
	import { app } from '$lib/state/app.svelte';
	import { fmt, ptToMm, contentOffsets, hitLabel, type Selection } from '$lib/preview/pages';
	import DevtoolsPanel from './DevtoolsPanel.svelte';

	let scroller: HTMLDivElement;
	let cw = $state(800);
	let ch = $state(600);
	const PAD = 24;
	const GAP = 24;

	const pages = $derived(app.docPages);
	const maxW = $derived(Math.max(1, ...pages.map((p) => p.width)));
	const maxH = $derived(Math.max(1, ...pages.map((p) => p.height)));

	/** CSS px per typst pt */
	const scale = $derived.by(() => {
		const fit = app.settings.fit;
		if (fit === 'width') return Math.max(0.1, (cw - PAD * 2 - 12) / maxW);
		if (fit === 'page') return Math.max(0.1, Math.min((cw - PAD * 2 - 12) / maxW, (ch - PAD * 2) / maxH));
		return (app.settings.zoom * 4) / 3;
	});
	$effect(() => {
		if (app.settings.fit && pages.length) app.settings.zoom = Math.round(((scale * 3) / 4) * 100) / 100;
	});

	// ---- only pages near the viewport get their contents rendered
	let scrollTop = $state(0);
	/** top edge of every page (and the end of the last), in px of scrolled content */
	const tops = $derived.by(() => {
		const out = [PAD];
		for (const p of pages) out.push(out[out.length - 1] + p.height * scale + GAP);
		return out;
	});
	/** index of the page at content position y, clamped */
	function pageAt(y: number, tops: number[]) {
		let lo = 0;
		let hi = Math.max(0, tops.length - 2);
		while (lo < hi) {
			const mid = (lo + hi + 1) >> 1;
			if (tops[mid] <= y) lo = mid;
			else hi = mid - 1;
		}
		return lo;
	}
	const first = $derived(pageAt(scrollTop - ch * 0.75, tops));
	const last = $derived(pages.length ? pageAt(scrollTop + ch * 1.75, tops) : -1);
	$effect(() => {
		const [a, b] = [first, last];
		untrack(() => app.setVisiblePages(a, b));
	});
	onDestroy(() => app.setVisiblePages(0, -1));

	// keep the same spot in view when the zoom level changes
	let laidOut = { scale: 0, tops: [PAD] };
	$effect(() => {
		const now = { scale, tops };
		const prev = laidOut;
		laidOut = now;
		if (!prev.scale || prev.scale === now.scale || prev.tops.length !== now.tops.length) return;
		const y = untrack(() => scrollTop);
		if (y <= PAD) return;
		const i = pageAt(y, prev.tops);
		scroller.scrollTop = now.tops[i] + ((y - prev.tops[i]) / prev.scale) * now.scale;
	});

	let hover = $state<Selection | null>(null);
	let selected = $state<Selection | null>(null);
	let altKey = $state(false);
	let pageEls: HTMLDivElement[] = $state([]);
	let clickRipples = $state<{ id: number; page: number; x: number; y: number }[]>([]);
	let rippleId = 0;

	function onResize(node: HTMLElement) {
		const ro = new ResizeObserver(() => {
			cw = node.clientWidth;
			ch = node.clientHeight;
		});
		ro.observe(node);
		return { destroy: () => ro.disconnect() };
	}

	/**
	 * Show a page as an image. Inline, every glyph would be a DOM node with its own
	 * transform, which the browser revisits on each frame of the whole app. The previous
	 * image stays up until the new one has loaded.
	 */
	function svgImage(img: HTMLImageElement, svg: string) {
		let current = '';
		let repairedFrom = '';
		const show = (markup: string) => {
			if (markup === current) return;
			current = markup;
			const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
			const old = img.src;
			img.src = url;
			if (old) URL.revokeObjectURL(old);
		};
		// not well-formed: let the lenient HTML parser repair it, once
		img.onerror = () => {
			const el = new DOMParser().parseFromString(current, 'text/html').querySelector('svg');
			const repaired = el && new XMLSerializer().serializeToString(el);
			if (!repaired || repairedFrom === current) return;
			repairedFrom = current;
			const url = URL.createObjectURL(new Blob([repaired], { type: 'image/svg+xml' }));
			URL.revokeObjectURL(img.src);
			img.src = url;
		};
		show(svg);
		return { update: show, destroy: () => URL.revokeObjectURL(img.src) };
	}

	function onWheel(e: WheelEvent) {
		if (!e.ctrlKey && !e.metaKey) return;
		e.preventDefault();
		app.settings.fit = null;
		app.settings.zoom = Math.min(8, Math.max(0.1, app.settings.zoom * (e.deltaY < 0 ? 1.1 : 1 / 1.1)));
	}

	function toPt(e: MouseEvent, i: number) {
		const r = pageEls[i].getBoundingClientRect();
		return { x: (e.clientX - r.left) / scale, y: (e.clientY - r.top) / scale };
	}

	// ---- inspector: hit-testing happens in the compiler (real frame tree)
	let inflight = false;
	let pendingMove: { e: MouseEvent; i: number } | null = null;
	async function onMove(e: MouseEvent, i: number) {
		altKey = e.altKey;
		if (!app.devtools.inspect) return;
		if (inflight) {
			pendingMove = { e, i };
			return;
		}
		inflight = true;
		try {
			const { x, y } = toPt(e, i);
			const chain = await app.inspect(i, x, y);
			hover = chain.length ? { page: i, chain, idx: chain.length - 1 } : null;
		} finally {
			inflight = false;
			if (pendingMove) {
				const p = pendingMove;
				pendingMove = null;
				onMove(p.e, p.i);
			}
		}
	}

	const effHover = $derived(hover && altKey && hover.idx > 0 ? { ...hover, idx: hover.idx - 1 } : hover);

	let downAt: { x: number; y: number } | null = null;
	async function onClick(e: MouseEvent, i: number) {
		const { x, y } = toPt(e, i);
		// only plain single clicks jump: not the 2nd/3rd click of a double/triple click, not drags
		const dragged = downAt && Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) > 4;
		if (!app.devtools.inspect && (e.detail > 1 || dragged)) return;
		if (app.devtools.inspect) {
			e.preventDefault();
			selected = effHover && effHover.page === i ? effHover : null;
			return;
		}
		if (window.getSelection()?.toString()) return;
		const id = ++rippleId;
		clickRipples = [...clickRipples, { id, page: i, x, y }];
		setTimeout(() => (clickRipples = clickRipples.filter((r) => r.id !== id)), 600);
		await app.jumpFromClick(i, x, y);
	}

	function walk(d: number) {
		if (!selected) return;
		const idx = Math.min(selected.chain.length - 1, Math.max(0, selected.idx + d));
		selected = { ...selected, idx };
	}

	$effect(() => {
		if (!app.devtools.inspect) {
			hover = null;
			selected = null;
		}
	});
	// a new layout invalidates hits
	$effect(() => {
		void pages;
		untrack(() => refreshSelection());
	});
	function refreshSelection() {
		hover = null;
		if (selected) {
			const s = selected;
			const h = s.chain[s.idx];
			app.inspect(s.page, h.x + h.w / 2, h.y + h.h / 2).then((chain) => {
				if (selected !== s) return;
				const idx = chain.findIndex((c) => c.kind === h.kind && c.name === h.name && Math.abs(c.w - h.w) < 2);
				selected = idx >= 0 ? { page: s.page, chain, idx } : null;
			});
		}
	}

	function onKey(e: KeyboardEvent) {
		altKey = e.altKey;
		if (!app.devtools.inspect || !selected) return;
		if (e.key === 'Escape') selected = null;
		else if (e.key === 'ArrowUp' && e.altKey) { walk(-1); e.preventDefault(); }
		else if (e.key === 'ArrowDown' && e.altKey) { walk(1); e.preventDefault(); }
	}

	// ---- editor cursor → preview
	let lastSeq = 0;
	$effect(() => {
		const marks = app.cursorMarks;
		if (!marks.length || marks[0].seq === lastSeq) return;
		lastSeq = marks[0].seq;
		const m = marks[0];
		if (!m.scroll) return;
		const el = pageEls[m.page];
		if (!el || !scroller) return;
		const sr = scroller.getBoundingClientRect();
		const pr = el.getBoundingClientRect();
		const top = pr.top + (m.y - m.h * 0.4) * scale;
		if (top < sr.top + 40 || top > sr.bottom - 40) {
			scroller.scrollBy({ top: top - (sr.top + sr.height / 2), behavior: 'smooth' });
		}
	});

	const geometry = $derived(new Map(app.geometry.map((g) => [g.page, g])));
	const showPanel = $derived(app.devtools.enabled || app.devtools.inspect || app.devtools.outlines || app.devtools.grid);
</script>

<svelte:window onkeydown={onKey} onkeyup={(e) => (altKey = e.altKey)} />

{#snippet box(sel: Selection, i: number, pinned: boolean)}
	{@const b = sel.chain[sel.idx]}
	{@const c = contentOffsets(b)}
	<div
		class="pointer-events-none absolute {pinned ? 'dt-selected' : 'dt-hover'}"
		style:left="{b.x * scale}px"
		style:top="{b.y * scale}px"
		style:width="{Math.max(1, b.w * scale)}px"
		style:height="{Math.max(1, b.h * scale)}px"
	></div>
	{#if c}
		{@const ix = (b.x + c.left) * scale}
		{@const iy = (b.y + c.top) * scale}
		{@const iw = (b.w - c.left - c.right) * scale}
		{@const ih = (b.h - c.top - c.bottom) * scale}
		<div
			class="dt-padding pointer-events-none absolute"
			style:left="{b.x * scale}px"
			style:top="{b.y * scale}px"
			style:width="{b.w * scale}px"
			style:height="{b.h * scale}px"
			style:clip-path="polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, {ix - b.x * scale}px {iy - b.y * scale}px, {ix - b.x * scale}px {iy - b.y * scale + ih}px, {ix - b.x * scale + iw}px {iy - b.y * scale + ih}px, {ix - b.x * scale + iw}px {iy - b.y * scale}px, {ix - b.x * scale}px {iy - b.y * scale}px)"
		></div>
		<div class="dt-inner pointer-events-none absolute" style:left="{ix}px" style:top="{iy}px" style:width="{iw}px" style:height="{ih}px"></div>
	{/if}
	{#if !pinned}
		<div
			class="dt-tip pointer-events-none absolute z-10"
			style:left="{b.x * scale}px"
			style:top="{b.y * scale > 28 ? b.y * scale - 26 : (b.y + b.h) * scale + 4}px"
		>
			<b class="text-sky-300">{hitLabel(b)}</b>
			<span>{fmt(b.w)} × {fmt(b.h)}pt</span>
			{#if b.loc}<span class="opacity-60">{b.loc.path.slice(1)}:{b.loc.line + 1}</span>{/if}
		</div>
	{/if}
{/snippet}

<div class="flex h-full min-h-0 flex-col">
	<div bind:this={scroller} use:onResize onwheel={onWheel} onscroll={(e) => (scrollTop = e.currentTarget.scrollTop)} class="relative min-h-0 flex-1 overflow-auto bg-preview">
		{#if pages.length === 0}
			<div class="text-muted-foreground flex h-full items-center justify-center text-sm">
				{#if !app.mainPath}No main file — right-click a .typ file and choose "Set as main file".
				{:else if app.compiling || !app.compilerReady}Compiling…
				{:else if app.errorCount}The document has errors.
				{:else}Nothing to show.{/if}
			</div>
		{/if}
		<div class="flex w-max min-w-full flex-col items-center gap-6" style:padding="{PAD}px">
			{#each pages as page, i (i)}
				{@const g = geometry.get(i + 1)}
				<!-- svelte-ignore a11y_no_static_element_interactions, a11y_click_events_have_key_events -->
				<div
					bind:this={pageEls[i]}
					class="page relative shrink-0 bg-white shadow-[0_0_0_1px_rgba(40,30,20,.08),3px_4px_0_rgba(40,30,20,.10)] {app.devtools.inspect ? 'cursor-crosshair' : 'cursor-text'}"
					style:width="{page.width * scale}px"
					style:height="{page.height * scale}px"
					onmousemove={(e) => onMove(e, i)}
					onmouseleave={() => (hover = null)}
					onmousedown={(e) => (downAt = { x: e.clientX, y: e.clientY })}
					onclick={(e) => onClick(e, i)}
				>
					{#if i >= first && i <= last}
					{@const svg = app.pageSvgs[i]?.svg}
					{#if svg}<img class="page-svg pointer-events-none absolute inset-0 size-full max-w-none select-none" alt="Page {i + 1}" draggable="false" use:svgImage={svg} />
					{:else if app.compilerCrashed}<p class="absolute inset-x-0 top-1/3 text-center text-sm text-neutral-500">Page unavailable: the compiler crashed on the current text.</p>{/if}

					{#if app.devtools.grid}
						<div
							class="pointer-events-none absolute inset-0"
							style:background-image="linear-gradient(to right, rgba(59,130,246,.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(59,130,246,.18) 1px, transparent 1px)"
							style:background-size="{app.devtools.gridStep * scale}px {app.devtools.gridStep * scale}px"
						></div>
					{/if}

					{#if app.devtools.enabled && g}
						{@const m = g.margin}
						{@const W = page.width}
						{@const H = page.height}
						<div class="pointer-events-none absolute inset-0 font-mono text-[10px] tabular-nums">
							<div class="dt-margin" style:left="0" style:top="0" style:width="100%" style:height="{m.top * scale}px"></div>
							<div class="dt-margin" style:left="0" style:bottom="0" style:width="100%" style:height="{m.bottom * scale}px"></div>
							<div class="dt-margin" style:left="0" style:top="{m.top * scale}px" style:width="{m.left * scale}px" style:bottom="{m.bottom * scale}px"></div>
							<div class="dt-margin" style:right="0" style:top="{m.top * scale}px" style:width="{m.right * scale}px" style:bottom="{m.bottom * scale}px"></div>
							<div
								class="dt-content"
								style:left="{m.left * scale}px"
								style:top="{m.top * scale}px"
								style:width="{(W - m.left - m.right) * scale}px"
								style:height="{(H - m.top - m.bottom) * scale}px"
							>
								{#if g.columns > 1 && g.gutter !== null}
									{@const cwid = (W - m.left - m.right - g.gutter * (g.columns - 1)) / g.columns}
									{#each Array(g.columns - 1) as _, c}
										<div class="dt-gutter" style:left="{(cwid * (c + 1) + g.gutter * c) * scale}px" style:width="{g.gutter * scale}px"></div>
									{/each}
								{/if}
							</div>
							<span class="dt-label" style:left="50%" style:top="{(m.top * scale) / 2}px">{fmt(m.top)}pt · {fmt(ptToMm(m.top))}mm</span>
							<span class="dt-label" style:left="50%" style:bottom="{(m.bottom * scale) / 2}px" style:transform="translate(-50%, 50%)">{fmt(m.bottom)}pt · {fmt(ptToMm(m.bottom))}mm</span>
							<span class="dt-label dt-vert" style:left="{(m.left * scale) / 2}px" style:top="50%">{fmt(m.left)}pt</span>
							<span class="dt-label dt-vert" style:right="{(m.right * scale) / 2}px" style:top="50%" style:transform="translate(50%, -50%) rotate(-90deg)">{fmt(m.right)}pt</span>
						</div>
					{/if}

					{#if selected && selected.page === i}{@render box(selected, i, true)}{/if}
					{#if effHover && effHover.page === i}{@render box(effHover, i, false)}{/if}

					{#each app.cursorMarks.filter((m) => m.page === i) as m (m.seq + ':' + m.x + ':' + m.y)}
						<div class="cursor-caret pointer-events-none absolute" style:left="{m.x * scale}px" style:top="{(m.y - m.h * 0.8) * scale}px" style:height="{m.h * scale}px"></div>
						{#if m.ripple}<div class="cursor-mark pointer-events-none absolute" style:left="{m.x * scale}px" style:top="{(m.y - m.h * 0.35) * scale}px"></div>{/if}
					{/each}
					{#each clickRipples.filter((r) => r.page === i) as r (r.id)}
						<div class="click-ripple pointer-events-none absolute" style:left="{r.x * scale}px" style:top="{r.y * scale}px"></div>
					{/each}
					{/if}
				</div>
			{/each}
		</div>
	</div>
	{#if showPanel}
		<DevtoolsPanel
			{selected}
			{pages}
			onWalk={walk}
			onPick={(idx) => selected && (selected = { ...selected, idx })}
			onClear={() => (selected = null)}
		/>
	{/if}
</div>

<style>
	.dt-margin { position: absolute; background: rgba(246, 178, 107, 0.32); }
	.dt-content { position: absolute; background: rgba(111, 168, 220, 0.1); outline: 1px dashed rgba(59, 130, 246, 0.65); }
	.dt-gutter { position: absolute; top: 0; bottom: 0; background: rgba(147, 196, 125, 0.35); }
	.dt-label {
		position: absolute; transform: translate(-50%, -50%); background: rgba(194, 120, 40, 0.92); color: white;
		padding: 0 4px; border-radius: 3px; white-space: nowrap; line-height: 15px;
	}
	.dt-vert { transform: translate(-50%, -50%) rotate(-90deg); }
	.dt-hover { background: rgba(111, 168, 220, 0.25); outline: 1px solid rgba(59, 130, 246, 0.9); }
	.dt-selected { outline: 2px solid rgb(236, 72, 153); }
	.dt-padding { background: rgba(147, 196, 125, 0.45); }
	.dt-inner { outline: 1px dashed rgba(59, 130, 246, 0.8); }
	.dt-tip {
		background: #1f2937; color: #f3f4f6; font: 11px/1.6 var(--font-mono); padding: 0 6px; border-radius: 4px;
		white-space: nowrap; display: flex; gap: 6px;
	}
	.cursor-mark, .click-ripple {
		width: 26px; height: 26px; margin: -13px 0 0 -13px; border-radius: 9999px;
		border: 2px solid var(--brand); animation: ripple 0.6s ease-out forwards;
	}
	.click-ripple { border-color: #ec4899; }
	.cursor-caret { width: 2px; margin-left: -1px; background: var(--brand); border-radius: 1px; animation: blink 1.1s steps(1) infinite; }
	@keyframes blink { 50% { opacity: 0; } }
	@keyframes ripple {
		from { transform: scale(0.2); opacity: 1; }
		to { transform: scale(1.6); opacity: 0; }
	}
</style>
