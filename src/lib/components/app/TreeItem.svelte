<script lang="ts">
	import Self from './TreeItem.svelte';
	import * as ContextMenu from '$lib/components/ui/context-menu';
	import Folder from '@lucide/svelte/icons/folder';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import Eye from '@lucide/svelte/icons/eye';
	import FileIcon from './FileIcon.svelte';
	import { app } from '$lib/state/app.svelte';
	import { prompt } from '$lib/state/prompt.svelte';
	import { dirname, type TreeNode } from '$lib/fs/project';
	import { toast } from 'svelte-sonner';

	let { node, depth = 0, expanded }: { node: TreeNode; depth?: number; expanded: Set<string> } = $props();

	const isDir = $derived(node.kind === 'directory');
	const open = $derived(expanded.has(node.path));
	const active = $derived(app.activePath === node.path);
	const isMain = $derived(app.mainPath === node.path);

	function toggle() {
		if (isDir) {
			if (expanded.has(node.path)) expanded.delete(node.path);
			else expanded.add(node.path);
		} else app.openFile(node.path);
	}

	async function newFile() {
		const dir = isDir ? node.path : dirname(node.path);
		const name = await prompt.ask('New file', 'untitled.typ');
		if (name) {
			expanded.add(dir);
			await app.createFile(`${dir === '/' ? '' : dir}/${name}`);
		}
	}
	async function newFolder() {
		const dir = isDir ? node.path : dirname(node.path);
		const name = await prompt.ask('New folder', 'folder');
		if (name) await app.createDir(`${dir === '/' ? '' : dir}/${name}`);
	}
	async function rename() {
		const name = await prompt.ask('Rename', node.name);
		if (name && name !== node.name) {
			const parent = dirname(node.path);
			await app.rename(node.path, `${parent === '/' ? '' : parent}/${name}`, isDir).catch((e) => toast.error(String(e)));
		}
	}
	async function remove() {
		if (await prompt.confirm(`Delete ${node.name}?`, isDir ? 'The folder and everything in it will be deleted from disk.' : 'The file will be deleted from disk.', 'Delete', true)) {
			await app.remove(node.path, isDir).catch((e) => toast.error(String(e)));
		}
	}
</script>

<ContextMenu.Root>
	<ContextMenu.Trigger>
		<button
			class="group hover:bg-sidebar-accent flex h-8 w-full items-center gap-2 rounded-md pr-2 text-left text-[13px] {active ? 'bg-sidebar-accent font-medium' : ''}"
			style:padding-left="{10 + depth * 14}px"
			onclick={toggle}
			ondblclick={() => !isDir && node.path.endsWith('.typ') && app.setMain(node.path)}
		>
			{#if isDir}
				{#if open}<FolderOpen class="text-muted-foreground size-3.5 shrink-0" />{:else}<Folder class="text-muted-foreground size-3.5 shrink-0" />{/if}
			{:else}
				<span class="text-muted-foreground shrink-0"><FileIcon path={node.path} /></span>
			{/if}
			<span class="truncate">{node.name}</span>
			{#if app.dirty.has(node.path)}<span class="bg-foreground/60 size-1.5 shrink-0 rounded-full" title="Unsaved"></span>{/if}
			<span class="flex-1"></span>
			{#if isMain}
				<span title="Main file (previewed)"><Eye class="text-muted-foreground size-3.5" /></span>
			{:else if isDir}
				<ChevronRight class="text-muted-foreground size-3.5 transition-transform {open ? 'rotate-90' : ''}" />
			{/if}
		</button>
	</ContextMenu.Trigger>
	<ContextMenu.Content class="w-48">
		{#if !isDir && node.path.endsWith('.typ')}
			<ContextMenu.Item onclick={() => app.setMain(node.path)} disabled={isMain}>Set as main file</ContextMenu.Item>
			<ContextMenu.Separator />
		{/if}
		<ContextMenu.Item onclick={newFile}>New file…</ContextMenu.Item>
		<ContextMenu.Item onclick={newFolder}>New folder…</ContextMenu.Item>
		<ContextMenu.Separator />
		<ContextMenu.Item onclick={rename}>Rename…</ContextMenu.Item>
		<ContextMenu.Item onclick={() => navigator.clipboard.writeText(node.path.slice(1))}>Copy path</ContextMenu.Item>
		<ContextMenu.Item class="text-destructive" onclick={remove}>Delete</ContextMenu.Item>
	</ContextMenu.Content>
</ContextMenu.Root>

{#if isDir && open}
	{#each node.children ?? [] as child (child.path)}
		<Self node={child} depth={depth + 1} {expanded} />
	{/each}
{/if}
