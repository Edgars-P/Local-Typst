<script lang="ts">
	import { app } from '$lib/state/app.svelte';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import * as DropdownMenu from '$lib/components/ui/dropdown-menu';
	import Bold from '@lucide/svelte/icons/bold';
	import Italic from '@lucide/svelte/icons/italic';
	import Underline from '@lucide/svelte/icons/underline';
	import Heading from '@lucide/svelte/icons/heading';
	import List from '@lucide/svelte/icons/list';
	import ListOrdered from '@lucide/svelte/icons/list-ordered';
	import Sigma from '@lucide/svelte/icons/sigma';
	import Code from '@lucide/svelte/icons/code';
	import AtSign from '@lucide/svelte/icons/at-sign';
	import MessageSquare from '@lucide/svelte/icons/message-square';
	import Plus from '@lucide/svelte/icons/plus';
	import CaseSensitive from '@lucide/svelte/icons/case-sensitive';

	const groups = [
		[{ cmd: 'bold', label: 'Bold (Ctrl+B)', icon: Bold }, { cmd: 'italic', label: 'Italic (Ctrl+I)', icon: Italic }, { cmd: 'underline', label: 'Underline (Ctrl+U)', icon: Underline }],
		[{ cmd: 'heading', label: 'Heading', icon: Heading }, { cmd: 'bullet', label: 'Bullet list', icon: List }, { cmd: 'numbered', label: 'Numbered list', icon: ListOrdered }, { cmd: 'math', label: 'Math', icon: Sigma }, { cmd: 'raw', label: 'Raw / code', icon: Code }, { cmd: 'ref', label: 'Reference', icon: AtSign }],
		[{ cmd: 'comment', label: 'Toggle comment (Ctrl+/)', icon: MessageSquare }],
	];
	const run = (c: string) => app.editor?.run(c);
</script>

<div class="flex h-11 shrink-0 items-center gap-1.5 px-2">
	<DropdownMenu.Root>
		<DropdownMenu.Trigger class="hover:bg-muted text-muted-foreground flex size-7 items-center justify-center rounded-md border" title="Insert"><CaseSensitive class="size-4" /></DropdownMenu.Trigger>
		<DropdownMenu.Content align="start">
			<DropdownMenu.Item onclick={() => run('strike')}>Strikethrough</DropdownMenu.Item>
			<DropdownMenu.Item onclick={() => run('label')}>Label</DropdownMenu.Item>
			<DropdownMenu.Separator />
			<DropdownMenu.Item onclick={() => run('image')}>Image</DropdownMenu.Item>
			<DropdownMenu.Item onclick={() => run('figure')}>Figure</DropdownMenu.Item>
			<DropdownMenu.Item onclick={() => run('table')}>Table</DropdownMenu.Item>
			<DropdownMenu.Item onclick={() => run('pagebreak')}>Page break</DropdownMenu.Item>
		</DropdownMenu.Content>
	</DropdownMenu.Root>
	{#each groups as g}
		<div class="flex items-center rounded-md border">
			{#each g as b}
				<Tooltip.Root>
					<Tooltip.Trigger class="hover:bg-muted text-foreground/80 flex size-7 items-center justify-center first:rounded-l-md last:rounded-r-md" onclick={() => run(b.cmd)}>
						<b.icon class="size-3.5" />
					</Tooltip.Trigger>
					<Tooltip.Content>{b.label}</Tooltip.Content>
				</Tooltip.Root>
			{/each}
		</div>
	{/each}
	<div class="flex-1"></div>
	{#if app.activePath && app.conflicts.has(app.activePath)}
		<button class="rounded bg-amber-100 px-2 py-0.5 text-xs text-amber-900" onclick={() => app.reloadFromDisk(app.activePath!)}>Changed on disk — reload</button>
	{/if}
</div>
