<script lang="ts">
	import { onMount } from 'svelte';
	import { Button } from '$lib/components/ui/button';
	import FolderOpen from '@lucide/svelte/icons/folder-open';
	import Clock from '@lucide/svelte/icons/clock';
	import X from '@lucide/svelte/icons/x';
	import { getRecent, forgetRecent, fsSupported, observerSupported, Project } from '$lib/fs/project';
	import { openFolder } from '$lib/state/actions';
	import { app } from '$lib/state/app.svelte';
	import { openSampleProject } from '$lib/fs/sample';
	import FlaskConical from '@lucide/svelte/icons/flask-conical';
	import Logo from './Logo.svelte';

	let recent = $state<Awaited<ReturnType<typeof getRecent>>>([]);
	onMount(async () => {
		recent = await getRecent();
		// reopen the last project silently if the browser still grants access
		const last = recent[0];
		if (last && !app.project && sessionStorage.getItem('typst-local:closed') !== '1') {
			try {
				const st = await (last.handle as any).queryPermission?.({ mode: 'readwrite' });
				if (st === 'granted') await app.openProject(new Project(last.handle), last.main);
			} catch {
				/* ignore */
			}
		}
	});
</script>

<div class="bg-preview flex h-full items-center justify-center p-8">
	<div class="bg-background w-full max-w-lg border shadow-[4px_5px_0_rgba(40,30,20,.08)]">
		<div class="flex items-center gap-3 border-b px-7 py-5">
			<Logo size={30} />
			<div>
				<h1 class="font-mono text-lg font-medium tracking-[0.22em] uppercase">Galley</h1>
				<p class="text-muted-foreground text-xs">A proofing desk for Typst documents on your disk</p>
			</div>
		</div>
		<div class="space-y-6 px-7 py-6">
			<p class="text-muted-foreground text-sm">Open a folder, edit it here or in any other program, and watch the proof update live. Everything stays on your machine.</p>
			{#if !fsSupported()}
				<div class="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">This browser lacks the File System Access API. Use a Chromium-based browser (Chrome, Edge) to open folders.</div>
			{/if}
			<div class="grid gap-2">
				<Button size="lg" class="w-full" onclick={openFolder} disabled={!fsSupported() || app.loading}>
					<FolderOpen /> {app.loading ? 'Opening…' : 'Open folder'}
				</Button>
				<Button variant="outline" class="w-full" onclick={async () => app.openProject(await openSampleProject())} disabled={app.loading}>
					<FlaskConical /> Try a sample project (browser storage)
				</Button>
			</div>
			{#if recent.length}
				<div>
					<h2 class="text-muted-foreground mb-1 flex items-center gap-1.5 font-mono text-[10.5px] tracking-[0.14em] uppercase"><Clock class="size-3" /> Recent</h2>
					<div class="divide-y border-y">
						{#each recent as r}
							<div class="group hover:bg-muted flex items-center">
								<button class="flex flex-1 items-baseline gap-3 px-2 py-2 text-left" onclick={() => app.openProject(new Project(r.handle), r.main)}>
									<span class="font-medium">{r.name}</span>
									<span class="text-muted-foreground truncate font-mono text-[11px]">{r.main?.slice(1) ?? ''}</span>
									<span class="text-muted-foreground ml-auto font-mono text-[11px] whitespace-nowrap tabular-nums">{new Date(r.openedAt).toLocaleDateString()}</span>
								</button>
								<button class="text-muted-foreground mr-1 rounded p-1 opacity-0 group-hover:opacity-100 hover:bg-background" title="Remove from list" onclick={async () => { await forgetRecent(r.handle); recent = await getRecent(); }}><X class="size-3.5" /></button>
							</div>
						{/each}
					</div>
				</div>
			{/if}
		</div>
		<p class="text-muted-foreground border-t px-7 py-3 font-mono text-[10.5px] leading-relaxed">
			Watching: {observerSupported() ? 'FileSystemObserver' : 'polling (FileSystemObserver unavailable)'} · Fonts: built-in defaults plus any .ttf/.otf in your folder<br />
			Independent project, not affiliated with Typst GmbH.
		</p>
	</div>
</div>
