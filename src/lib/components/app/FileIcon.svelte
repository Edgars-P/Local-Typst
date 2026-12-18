<script lang="ts">
	import FileText from '@lucide/svelte/icons/file-text';
	import FileImage from '@lucide/svelte/icons/file-image';
	import FileCode from '@lucide/svelte/icons/file-code';
	import FileType from '@lucide/svelte/icons/file-type';
	import File from '@lucide/svelte/icons/file';
	import BookMarked from '@lucide/svelte/icons/book-marked';
	import { ext, isImage, isFont } from '$lib/fs/project';
	let { path, class: cls = 'size-3.5' }: { path: string; class?: string } = $props();
	const e = $derived(ext(path));
</script>

{#if e === 'typ'}<FileText class={cls} />
{:else if e === 'bib' || e === 'yml' || e === 'yaml'}<BookMarked class={cls} />
{:else if isImage(path)}<FileImage class={cls} />
{:else if isFont(path)}<FileType class={cls} />
{:else if ['json', 'toml', 'xml', 'csv', 'js', 'ts', 'css', 'html'].includes(e)}<FileCode class={cls} />
{:else}<File class={cls} />{/if}
