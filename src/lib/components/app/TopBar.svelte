<script lang="ts">
	import * as Menubar from '$lib/components/ui/menubar';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import { app } from '$lib/state/app.svelte';
	import { openFolder, newFile, zoomBy } from '$lib/state/actions';
	import Logo from './Logo.svelte';

	let { onSettings, onAbout }: { onSettings: () => void; onAbout: () => void } = $props();
	const crumbs = $derived(app.activePath ? app.activePath.slice(1).split('/') : []);
	const mod = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl+';
</script>

<header class="bg-sidebar relative flex h-9 shrink-0 items-center gap-1 border-b px-2 text-[13px]">
	<button
		class="hover:bg-sidebar-accent mr-1 flex items-center gap-2 rounded px-1.5 py-1 disabled:pointer-events-none"
		title="Close folder"
		onclick={() => app.closeProject(true)}
		disabled={!app.project}
	>
		<Logo size={16} />
		<span class="font-mono text-[11px] font-medium tracking-[0.18em] uppercase">Galley</span>
	</button>
	<span class="bg-border mx-1 h-4 w-px"></span>
	<Menubar.Root class="h-8 border-none bg-transparent p-0 shadow-none">
		<Menubar.Menu>
			<Menubar.Trigger class="px-2 py-1 font-normal">File</Menubar.Trigger>
			<Menubar.Content>
				<Menubar.Item onclick={openFolder}>Open folder…<Menubar.Shortcut>{mod}O</Menubar.Shortcut></Menubar.Item>
				<Menubar.Item onclick={newFile} disabled={!app.project}>New file…</Menubar.Item>
				<Menubar.Separator />
				<Menubar.Item onclick={() => app.save()} disabled={!app.activePath}>Save<Menubar.Shortcut>{mod}S</Menubar.Shortcut></Menubar.Item>
				<Menubar.Item onclick={() => app.saveAll()} disabled={!app.dirty.size}>Save all</Menubar.Item>
				<Menubar.CheckboxItem bind:checked={app.settings.autosave}>Auto save</Menubar.CheckboxItem>
				<Menubar.Separator />
				<Menubar.Item onclick={() => app.exportPdf()} disabled={!app.mainPath}>Download PDF<Menubar.Shortcut>{mod}⇧E</Menubar.Shortcut></Menubar.Item>
				<Menubar.Item onclick={() => app.exportPdfToFolder()} disabled={!app.mainPath}>Export PDF next to main file</Menubar.Item>
				<Menubar.Item onclick={() => app.exportSvg()} disabled={!app.docPages.length}>Download SVG</Menubar.Item>
				<Menubar.Separator />
				<Menubar.Item onclick={() => app.closeProject(true)} disabled={!app.project}>Close folder</Menubar.Item>
			</Menubar.Content>
		</Menubar.Menu>
		<Menubar.Menu>
			<Menubar.Trigger class="px-2 py-1 font-normal">Edit</Menubar.Trigger>
			<Menubar.Content>
				<Menubar.Item onclick={() => app.editor?.run('undo')}>Undo<Menubar.Shortcut>{mod}Z</Menubar.Shortcut></Menubar.Item>
				<Menubar.Item onclick={() => app.editor?.run('redo')}>Redo<Menubar.Shortcut>{mod}Y</Menubar.Shortcut></Menubar.Item>
				<Menubar.Separator />
				<Menubar.Item onclick={() => app.editor?.run('find')}>Find / replace<Menubar.Shortcut>{mod}F</Menubar.Shortcut></Menubar.Item>
				<Menubar.Item onclick={() => app.editor?.run('comment')}>Toggle comment<Menubar.Shortcut>{mod}/</Menubar.Shortcut></Menubar.Item>
				<Menubar.Separator />
				<Menubar.Item onclick={onSettings}>Settings…</Menubar.Item>
			</Menubar.Content>
		</Menubar.Menu>
		<Menubar.Menu>
			<Menubar.Trigger class="px-2 py-1 font-normal">View</Menubar.Trigger>
			<Menubar.Content>
				<Menubar.CheckboxItem bind:checked={app.settings.showFiles}>Side panel</Menubar.CheckboxItem>
				<Menubar.CheckboxItem bind:checked={app.settings.showPreview}>Preview</Menubar.CheckboxItem>
				<Menubar.CheckboxItem bind:checked={app.settings.lineWrap}>Word wrap</Menubar.CheckboxItem>
				<Menubar.CheckboxItem bind:checked={app.settings.dark}>Dark theme</Menubar.CheckboxItem>
				<Menubar.Separator />
				<Menubar.Item onclick={() => zoomBy(1.1)}>Zoom in</Menubar.Item>
				<Menubar.Item onclick={() => zoomBy(1 / 1.1)}>Zoom out</Menubar.Item>
				<Menubar.Item onclick={() => (app.settings.fit = 'width')}>Fit width</Menubar.Item>
				<Menubar.Item onclick={() => (app.settings.fit = 'page')}>Fit page</Menubar.Item>
				<Menubar.Separator />
				<Menubar.Sub>
					<Menubar.SubTrigger>Layout devtools</Menubar.SubTrigger>
					<Menubar.SubContent>
						<Menubar.CheckboxItem bind:checked={app.devtools.enabled}>Page margins &amp; columns</Menubar.CheckboxItem>
						<Menubar.CheckboxItem bind:checked={app.devtools.outlines}>Outline blocks &amp; boxes</Menubar.CheckboxItem>
						<Menubar.CheckboxItem bind:checked={app.devtools.inspect}>Inspect elements</Menubar.CheckboxItem>
						<Menubar.CheckboxItem bind:checked={app.devtools.grid}>Grid (5mm)</Menubar.CheckboxItem>
					</Menubar.SubContent>
				</Menubar.Sub>
			</Menubar.Content>
		</Menubar.Menu>
		<Menubar.Menu>
			<Menubar.Trigger class="px-2 py-1 font-normal">Help</Menubar.Trigger>
			<Menubar.Content>
				<Menubar.Item onclick={() => window.open('https://typst.app/docs/', '_blank')}>Typst documentation</Menubar.Item>
				<Menubar.Item onclick={() => window.open('https://typst.app/universe/', '_blank')}>Typst Universe (packages)</Menubar.Item>
				<Menubar.Separator />
				<Menubar.Item onclick={onAbout}>About</Menubar.Item>
			</Menubar.Content>
		</Menubar.Menu>
	</Menubar.Root>

	<div class="text-muted-foreground ml-auto flex min-w-0 items-center gap-1.5 pr-1 font-mono text-[11px]">
		{#if app.project}
			<FolderOpen class="size-3.5 shrink-0" />
			<span>{app.project.name}</span>
			{#each crumbs as c, i}
				<span class="opacity-40">/</span>
				<span class={i === crumbs.length - 1 ? 'text-foreground font-medium' : ''}>{c}</span>
			{/each}
			{#if app.activePath && app.dirty.has(app.activePath)}<span class="opacity-70">•</span>{/if}
		{/if}
	</div>
</header>
