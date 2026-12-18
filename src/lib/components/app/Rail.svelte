<script lang="ts">
	import { app, type SidePanel } from '$lib/state/app.svelte';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import Files from '@lucide/svelte/icons/files';
	import Search from '@lucide/svelte/icons/search';
	import ListTree from '@lucide/svelte/icons/list-tree';
	import Bug from '@lucide/svelte/icons/circle-alert';
	import Ruler from '@lucide/svelte/icons/ruler';
	import Moon from '@lucide/svelte/icons/moon';
	import Sun from '@lucide/svelte/icons/sun';
	import Settings from '@lucide/svelte/icons/settings';

	let { onSettings }: { onSettings: () => void } = $props();

	const items: { id: SidePanel; label: string; icon: typeof Files }[] = [
		{ id: 'files', label: 'Files', icon: Files },
		{ id: 'search', label: 'Search', icon: Search },
		{ id: 'outline', label: 'Outline', icon: ListTree },
		{ id: 'problems', label: 'Problems', icon: Bug },
	];
	function pick(id: SidePanel) {
		if (app.sidePanel === id && app.settings.showFiles) app.settings.showFiles = false;
		else {
			app.sidePanel = id;
			app.settings.showFiles = true;
		}
	}
	const count = $derived(app.errorCount + app.warningCount);
</script>

<nav class="bg-sidebar flex w-11 shrink-0 flex-col items-center gap-0.5 border-r py-1.5">
	{#each items as it}
		<Tooltip.Root>
			<Tooltip.Trigger
				class="rail-btn {app.sidePanel === it.id && app.settings.showFiles ? 'rail-active' : ''}"
				onclick={() => pick(it.id)}
			>
				<it.icon class="size-[18px]" />
				{#if it.id === 'problems' && count}
					<span class="absolute top-0.5 right-0.5 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-1 text-[9px] font-semibold text-white {app.errorCount ? 'bg-rose-500' : 'bg-amber-500'}">{count}</span>
				{/if}
			</Tooltip.Trigger>
			<Tooltip.Content side="right">{it.label}</Tooltip.Content>
		</Tooltip.Root>
	{/each}
	<Tooltip.Root>
		<Tooltip.Trigger
			class="rail-btn {app.devtools.enabled ? 'rail-active' : ''}"
			onclick={() => (app.devtools.enabled = !app.devtools.enabled)}
		>
			<Ruler class="size-[18px]" />
		</Tooltip.Trigger>
		<Tooltip.Content side="right">Layout devtools</Tooltip.Content>
	</Tooltip.Root>
	<div class="flex-1"></div>
	<Tooltip.Root>
		<Tooltip.Trigger class="rail-btn" onclick={() => (app.settings.dark = !app.settings.dark)}>
			{#if app.settings.dark}<Sun class="size-[18px]" />{:else}<Moon class="size-[18px]" />{/if}
		</Tooltip.Trigger>
		<Tooltip.Content side="right">Toggle theme</Tooltip.Content>
	</Tooltip.Root>
	<Tooltip.Root>
		<Tooltip.Trigger class="rail-btn" onclick={onSettings}>
			<Settings class="size-[18px]" />
		</Tooltip.Trigger>
		<Tooltip.Content side="right">Settings</Tooltip.Content>
	</Tooltip.Root>
</nav>

<style>
	/* active item: vermilion bar on the left edge rather than a filled tile */
	:global(.rail-btn) {
		position: relative;
		display: flex;
		width: 2.75rem;
		height: 2.25rem;
		align-items: center;
		justify-content: center;
		color: var(--muted-foreground);
	}
	:global(.rail-btn:hover) {
		color: var(--foreground);
	}
	:global(.rail-btn.rail-active) {
		color: var(--foreground);
	}
	:global(.rail-btn.rail-active)::before {
		content: '';
		position: absolute;
		left: 0;
		top: 7px;
		bottom: 7px;
		width: 2px;
		background: var(--brand);
	}
</style>
