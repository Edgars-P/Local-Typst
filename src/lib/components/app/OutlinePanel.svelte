<script lang="ts">
	import { app } from '$lib/state/app.svelte';

	let tick = $state(0);
	// re-read buffers periodically while visible (buffers are a plain Map)
	$effect(() => {
		const t = setInterval(() => tick++, 800);
		return () => clearInterval(t);
	});
	const headings = $derived.by(() => {
		void tick;
		const path = app.activePath?.endsWith('.typ') ? app.activePath : app.mainPath;
		const text = path ? app.buffers.get(path) : undefined;
		if (!path || !text) return [];
		const out: { path: string; level: number; title: string; line: number }[] = [];
		let inRaw = false;
		text.split('\n').forEach((l, i) => {
			if (l.trimStart().startsWith('```')) inRaw = !inRaw;
			const m = !inRaw && /^\s*(=+)\s+(.+?)\s*(<[^>]+>)?\s*$/.exec(l);
			if (m) out.push({ path, level: m[1].length, title: m[2], line: i });
		});
		return out;
	});
</script>

<div class="flex h-full flex-col">
	<div class="flex h-11 shrink-0 items-center px-3 text-sm font-semibold">Outline</div>
	<div class="min-h-0 flex-1 overflow-auto px-1.5 pb-4">
		{#each headings as h}
			<button
				class="hover:bg-sidebar-accent block w-full truncate rounded py-1 pr-2 text-left text-[13px]"
				style:padding-left="{8 + (h.level - 1) * 12}px"
				onclick={() => app.editor?.reveal(h.path, h.line, 0)}
			>{h.title}</button>
		{:else}
			<p class="text-muted-foreground px-2 text-xs">No headings in the current file.</p>
		{/each}
	</div>
</div>
