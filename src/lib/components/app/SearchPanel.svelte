<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	import { isText } from '$lib/fs/project';
	import { Input } from '$lib/components/ui/input';

	let query = $state('');
	let results = $state<{ path: string; line: number; col: number; text: string }[]>([]);
	let timer: ReturnType<typeof setTimeout>;

	async function run(q: string) {
		const p = app.project;
		if (!p || q.length < 2) return (results = []);
		const out: typeof results = [];
		const lq = q.toLowerCase();
		for (const path of p.files.keys()) {
			if (!isText(path)) continue;
			if (q !== query || out.length >= 500) break;
			const text = app.buffers.get(path) ?? (await p.readText(path));
			text.split('\n').forEach((line, i) => {
				const c = line.toLowerCase().indexOf(lq);
				if (c >= 0 && out.length < 500) out.push({ path, line: i, col: c, text: line.trim().slice(0, 120) });
			});
		}
		if (q === query) results = out;
	}
	$effect(() => {
		const q = query;
		clearTimeout(timer);
		timer = setTimeout(() => run(q), 150);
	});
</script>

<div class="flex h-full flex-col">
	<div class="flex h-11 shrink-0 items-center px-3 text-sm font-semibold">Search</div>
	<div class="px-3 pb-2"><Input placeholder="Search in project…" bind:value={query} class="h-8" /></div>
	<div class="min-h-0 flex-1 overflow-auto px-1.5 text-xs">
		{#each results as r}
			<button
				class="hover:bg-sidebar-accent block w-full rounded px-2 py-1 text-left"
				onclick={() => app.openFile(r.path).then(() => app.editor?.reveal(r.path, r.line, r.col, r.line, r.col + query.length))}
			>
				<div class="text-muted-foreground">{r.path.slice(1)}:{r.line + 1}</div>
				<div class="truncate font-mono">{r.text}</div>
			</button>
		{/each}
		{#if query.length >= 2 && !results.length}<p class="text-muted-foreground px-2">No results.</p>{/if}
	</div>
</div>
