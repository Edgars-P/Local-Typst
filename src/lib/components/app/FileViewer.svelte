<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	let { path }: { path: string } = $props();
	let url = $state<string | null>(null);
	let size = $state('');
	$effect(() => {
		const p = path;
		let u: string | null = null;
		app.project?.files.get(p)?.handle.getFile().then((f) => {
			u = URL.createObjectURL(f);
			url = u;
			size = `${(f.size / 1024).toFixed(1)} KB`;
		});
		return () => u && URL.revokeObjectURL(u);
	});
	const isImg = $derived(/\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(path));
</script>

<div class="bg-muted/40 flex h-full flex-col items-center justify-center gap-3 p-6">
	{#if isImg && url}
		<img src={url} alt={path} class="max-h-[80%] max-w-full rounded border bg-[repeating-conic-gradient(#eee_0_25%,#fff_0_50%)] bg-[length:16px_16px] shadow-sm" />
	{:else}
		<p class="text-muted-foreground">Binary file — no editor available.</p>
	{/if}
	<p class="text-muted-foreground text-xs">{path.slice(1)} · {size}</p>
</div>
