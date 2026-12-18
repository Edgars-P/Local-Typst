<script lang="ts">
	import { SvelteSet } from 'svelte/reactivity';
	import TreeItem from './TreeItem.svelte';
	import { Button } from '$lib/components/ui/button';
	import FilePlus from '@lucide/svelte/icons/file-plus';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import Upload from '@lucide/svelte/icons/upload';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import { app } from '$lib/state/app.svelte';
	import { prompt } from '$lib/state/prompt.svelte';

	const expanded = new SvelteSet<string>();
	let fileInput: HTMLInputElement;
	let dragOver = $state(false);

	async function newFile() {
		const name = await prompt.ask('New file', 'untitled.typ', 'Path relative to the project root. Folders are created as needed.');
		if (name) await app.createFile('/' + name.replace(/^\/+/, ''));
	}
	async function newFolder() {
		const name = await prompt.ask('New folder', 'folder');
		if (name) await app.createDir('/' + name.replace(/^\/+/, ''));
	}
	function onDrop(e: DragEvent) {
		e.preventDefault();
		dragOver = false;
		if (e.dataTransfer?.files.length) app.importFiles('/', e.dataTransfer.files);
	}
</script>

<div class="flex h-full flex-col">
	<div class="flex h-11 shrink-0 items-center gap-0.5 px-3">
		<span class="flex-1 text-sm font-semibold">Files</span>
		<Button variant="outline" size="icon-xs" title="New file" onclick={newFile}><FilePlus /></Button>
		<Button variant="outline" size="icon-xs" title="New folder" onclick={newFolder}><FolderPlus /></Button>
		<Button variant="outline" size="icon-xs" title="Upload files into the project" onclick={() => fileInput.click()}><Upload /></Button>
		<Button variant="ghost" size="icon-xs" title="Rescan folder" onclick={() => app.project?.scheduleRescan(0)}><RefreshCw /></Button>
		<input bind:this={fileInput} type="file" multiple class="hidden" onchange={(e) => {
			const f = (e.currentTarget as HTMLInputElement).files;
			if (f) app.importFiles('/', f);
			(e.currentTarget as HTMLInputElement).value = '';
		}} />
	</div>
	<!-- svelte-ignore a11y_no_static_element_interactions -->
	<div
		class="min-h-0 flex-1 overflow-auto px-1.5 pb-4 {dragOver ? 'bg-brand/5 outline-brand outline-2 -outline-offset-2 outline-dashed' : ''}"
		ondragover={(e) => { e.preventDefault(); dragOver = true; }}
		ondragleave={() => (dragOver = false)}
		ondrop={onDrop}
	>
		{#if app.tree}
			{#each app.tree.children ?? [] as node (node.path)}
				<TreeItem {node} {expanded} />
			{/each}
		{/if}
	</div>
	<div class="text-muted-foreground flex items-center gap-1.5 border-t px-3 py-1.5 text-[11px]">
		<span class="size-1.5 rounded-full {app.watchMode === 'observer' ? 'bg-emerald-500' : app.watchMode === 'polling' ? 'bg-amber-500' : 'bg-neutral-400'}"></span>
		{app.watchMode === 'observer' ? 'Watching (FileSystemObserver)' : app.watchMode === 'polling' ? 'Watching (polling)' : 'Not watching'}
	</div>
</div>
