<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	import { fmt, ptToMm, paperName, contentOffsets, hitLabel, hitDetail, type Selection } from '$lib/preview/pages';
	import BoxModel from './BoxModel.svelte';
	import { Button } from '$lib/components/ui/button';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import X from '@lucide/svelte/icons/x';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronUp from '@lucide/svelte/icons/chevron-up';
	import Code from '@lucide/svelte/icons/code';

	let {
		selected,
		pages,
		onWalk,
		onPick,
		onClear,
	}: {
		selected: Selection | null;
		pages: { width: number; height: number }[];
		onWalk: (d: number) => void;
		onPick: (idx: number) => void;
		onClear: () => void;
	} = $props();

	let open = $state(true);
	let pageIdx = $state(0);
	$effect(() => {
		if (selected) pageIdx = selected.page;
	});
	const page = $derived(pages[Math.min(pageIdx, pages.length - 1)]);
	const geom = $derived(app.geometry.find((p) => p.page === pageIdx + 1) ?? null);
	const hit = $derived(selected ? selected.chain[selected.idx] : null);
	const pad = $derived(hit ? contentOffsets(hit) : null);

	function goto() {
		const l = hit?.loc;
		if (!l || l.package) return;
		app.openFile(l.path).then(() => app.editor?.reveal(l.path, l.line, l.col));
	}
</script>

<div class="bg-background border-t text-xs">
	<div class="flex h-8 items-center gap-2 border-b px-2">
		<span class="font-medium">Layout devtools</span>
		<span class="text-muted-foreground truncate">
			{#if app.devtools.inspect}Hover to inspect · click to pin · hold Alt for parent · Alt+↑/↓ walk the tree{:else}Enable "Inspect" to pick elements{/if}
		</span>
		<div class="flex-1"></div>
		<Button variant="ghost" size="icon-xs" onclick={() => (open = !open)} title={open ? 'Collapse' : 'Expand'}>
			{#if open}<ChevronDown />{:else}<ChevronUp />{/if}
		</Button>
	</div>
	{#if open}
		<div class="grid max-h-72 grid-cols-2 divide-x overflow-auto">
			<section class="space-y-2 p-3">
				<div class="flex items-center gap-2">
					<h4 class="font-semibold">Page</h4>
					<select class="bg-background rounded border px-1 py-0.5" bind:value={pageIdx}>
						{#each pages as _, i}<option value={i}>{i + 1}</option>{/each}
					</select>
					{#if page}
						<span class="text-muted-foreground font-mono">
							{fmt(page.width)} × {fmt(page.height)}pt ({fmt(ptToMm(page.width), 0)} × {fmt(ptToMm(page.height), 0)}mm){paperName(page.width, page.height) ? ' · ' + paperName(page.width, page.height) : ''}
						</span>
					{/if}
				</div>
				{#if geom && page}
					<BoxModel outer={geom.margin} width={page.width - geom.margin.left - geom.margin.right} height={page.height - geom.margin.top - geom.margin.bottom} />
					{#if geom.columns > 1}<div class="text-muted-foreground text-center">{geom.columns} columns · gutter {fmt(geom.gutter ?? 0)}pt</div>{/if}
				{:else if !app.devtools.enabled}
					<p class="text-muted-foreground">Turn on <b>Margins</b> to compute page geometry.</p>
				{:else}
					<p class="text-muted-foreground">No page metadata (the document may override <code>page.foreground</code>).</p>
				{/if}
			</section>
			<section class="min-w-0 space-y-2 p-3">
				<div class="flex items-center gap-1">
					<h4 class="font-semibold">Element</h4>
					<div class="flex-1"></div>
					<Button variant="ghost" size="icon-xs" disabled={!hit?.loc || !!hit?.loc?.package} onclick={goto} title="Go to source"><Code /></Button>
					<Button variant="ghost" size="icon-xs" disabled={!selected || selected.idx === 0} onclick={() => onWalk(-1)} title="Parent (Alt+↑)"><ArrowUp /></Button>
					<Button variant="ghost" size="icon-xs" disabled={!selected || selected.idx === selected.chain.length - 1} onclick={() => onWalk(1)} title="Child (Alt+↓)"><ArrowDown /></Button>
					<Button variant="ghost" size="icon-xs" disabled={!selected} onclick={onClear} title="Clear (Esc)"><X /></Button>
				</div>
				{#if selected && hit}
					<div class="flex flex-wrap items-center gap-0.5 font-mono text-[10px]">
						{#each selected.chain as c, k}
							{#if k}<span class="text-muted-foreground">›</span>{/if}
							<button class="rounded px-1 {k === selected.idx ? 'bg-pink-100 text-pink-700 dark:bg-pink-950 dark:text-pink-300' : 'hover:bg-muted'}" onclick={() => onPick(k)}>{hitLabel(c)}</button>
						{/each}
					</div>
					<div class="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 font-mono">
						<span class="text-muted-foreground">kind</span><span class="text-pink-600">{hit.kind}{hit.name ? ` · ${hit.name}` : ''}</span>
						{#if hit.snippet}<span class="text-muted-foreground">args</span><span class="truncate" title={hit.snippet}>{hit.snippet}</span>{/if}
						{#if hitDetail(hit)}<span class="text-muted-foreground">info</span><span class="truncate" title={hitDetail(hit)}>{hitDetail(hit)}</span>{/if}
						{#if hit.loc}
							<span class="text-muted-foreground">source</span>
							<button class="truncate text-left text-sky-600 hover:underline" onclick={goto}>{hit.loc.package ? hit.loc.package + ' ' : ''}{hit.loc.path.slice(1)}:{hit.loc.line + 1}:{hit.loc.col + 1}</button>
						{/if}
						<span class="text-muted-foreground">position</span><span>{fmt(hit.x)}, {fmt(hit.y)}pt · {fmt(ptToMm(hit.x))}, {fmt(ptToMm(hit.y))}mm</span>
						<span class="text-muted-foreground">size</span><span>{fmt(hit.w)} × {fmt(hit.h)}pt · {fmt(ptToMm(hit.w))} × {fmt(ptToMm(hit.h))}mm</span>
						{#if geom && page}
							<span class="text-muted-foreground">from margins</span>
							<span>L {fmt(hit.x - geom.margin.left)} · T {fmt(hit.y - geom.margin.top)} · R {fmt(page.width - geom.margin.right - hit.x - hit.w)}pt</span>
						{/if}
					</div>
					{#if pad}
						<BoxModel outerLabel="frame" innerLabel="inset" outer={{ top: 0, left: 0, right: 0, bottom: 0 }} inner={pad} width={hit.w - pad.left - pad.right} height={hit.h - pad.top - pad.bottom} />
						<p class="text-muted-foreground text-[10px]">Inset = space between the frame edge and its painted content (exact on the side where content touches the inset).</p>
					{/if}
				{:else}
					<p class="text-muted-foreground">Nothing selected.</p>
				{/if}
			</section>
		</div>
	{/if}
</div>
