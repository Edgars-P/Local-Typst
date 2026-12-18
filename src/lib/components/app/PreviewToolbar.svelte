<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	import { zoomBy } from '$lib/state/actions';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import { Button } from '$lib/components/ui/button';
	import Minus from '@lucide/svelte/icons/minus';
	import Plus from '@lucide/svelte/icons/plus';
	import MoveHorizontal from '@lucide/svelte/icons/move-horizontal';
	import Maximize from '@lucide/svelte/icons/maximize';
	import Download from '@lucide/svelte/icons/download';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import Loader from '@lucide/svelte/icons/loader-circle';
	import Frame from '@lucide/svelte/icons/frame';
	import SquareDashed from '@lucide/svelte/icons/square-dashed';
	import Crosshair from '@lucide/svelte/icons/crosshair';
	import Grid from '@lucide/svelte/icons/grid-3x3';

	const tools = [
		{ key: 'enabled', label: 'Page margins & columns', icon: Frame },
		{ key: 'outlines', label: 'Outline blocks & boxes', icon: SquareDashed },
		{ key: 'inspect', label: 'Inspect elements', icon: Crosshair },
		{ key: 'grid', label: 'Grid (5mm)', icon: Grid },
	] as const;
</script>

<div class="flex h-11 shrink-0 items-center gap-1.5 px-2">
	<div class="flex items-center rounded-md border">
		{#each tools as t}
			<Tooltip.Root>
				<Tooltip.Trigger
					class="flex size-7 items-center justify-center first:rounded-l-md last:rounded-r-md {app.devtools[t.key] ? 'bg-brand/12 text-brand' : 'hover:bg-muted text-foreground/70'}"
					onclick={() => (app.devtools[t.key] = !app.devtools[t.key])}
				>
					<t.icon class="size-3.5" />
				</Tooltip.Trigger>
				<Tooltip.Content>{t.label}</Tooltip.Content>
			</Tooltip.Root>
		{/each}
	</div>
	<div class="flex items-center rounded-md border">
		<button class="hover:bg-muted flex size-7 items-center justify-center rounded-l-md" title="Zoom out" onclick={() => zoomBy(1 / 1.1)}><Minus class="size-3.5" /></button>
		<button class="hover:bg-muted h-7 w-12 border-x text-xs tabular-nums" title="Reset to 100%" onclick={() => { app.settings.fit = null; app.settings.zoom = 1; }}>{Math.round(app.settings.zoom * 100)}%</button>
		<button class="hover:bg-muted flex size-7 items-center justify-center rounded-r-md" title="Zoom in" onclick={() => zoomBy(1.1)}><Plus class="size-3.5" /></button>
	</div>
	<div class="flex items-center rounded-md border">
		<button class="flex size-7 items-center justify-center rounded-l-md {app.settings.fit === 'width' ? 'bg-muted' : 'hover:bg-muted'}" title="Fit width" onclick={() => (app.settings.fit = 'width')}><MoveHorizontal class="size-3.5" /></button>
		<button class="flex size-7 items-center justify-center rounded-r-md {app.settings.fit === 'page' ? 'bg-muted' : 'hover:bg-muted'}" title="Fit page" onclick={() => (app.settings.fit = 'page')}><Maximize class="size-3.5" /></button>
	</div>
	<div class="flex-1"></div>
	<span class="text-muted-foreground flex items-center gap-1 text-[11px] tabular-nums">
		{#if app.compiling || !app.compilerReady}<Loader class="size-3 animate-spin" />{/if}
		{#if app.compileMs !== null}{Math.round(app.compileMs)} ms{/if}
	</span>
	<div class="flex items-center">
		<Button variant="outline" size="sm" class="h-7 rounded-r-none px-2" onclick={() => app.exportPdf()} disabled={!app.mainPath}><Download class="size-3.5" /> PDF</Button>
		<DropdownMenu.Root>
			<DropdownMenu.Trigger class="hover:bg-muted flex h-7 items-center rounded-r-md border border-l-0 px-1"><ChevronDown class="size-3.5" /></DropdownMenu.Trigger>
			<DropdownMenu.Content align="end">
				<DropdownMenu.Item onclick={() => app.exportPdf()}>Download PDF</DropdownMenu.Item>
				<DropdownMenu.Item onclick={() => app.exportPdfToFolder()}>Write PDF into project folder</DropdownMenu.Item>
				<DropdownMenu.Item onclick={() => app.exportSvg()}>Download SVG</DropdownMenu.Item>
			</DropdownMenu.Content>
		</DropdownMenu.Root>
	</div>
</div>
