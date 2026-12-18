<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
</script>

<div class="flex h-full flex-col">
	<div class="flex h-11 shrink-0 items-center px-3 text-sm font-semibold">Problems</div>
	<div class="min-h-0 flex-1 overflow-auto px-1.5 pb-4 text-xs">
		{#each app.diagnostics as d}
			{@const line = Number(d.range.split(':')[0]) + 1}
			<button class="hover:bg-sidebar-accent flex w-full gap-2 rounded px-2 py-1.5 text-left" onclick={() => app.revealDiagnostic(d)}>
				{#if d.severity === 'error'}<CircleX class="mt-0.5 size-3.5 shrink-0 text-rose-600" />{:else}<TriangleAlert class="mt-0.5 size-3.5 shrink-0 text-amber-600" />{/if}
				<div class="min-w-0">
					<div>{d.message}</div>
					{#each d.hints ?? [] as h}<div class="text-muted-foreground">hint: {h}</div>{/each}
					<div class="text-muted-foreground">{d.package ? d.package + ' ' : ''}{d.path.slice(1)}:{line}</div>
				</div>
			</button>
		{:else}
			<p class="text-muted-foreground px-2">No problems.</p>
		{/each}
	</div>
</div>
