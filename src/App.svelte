<script lang="ts">
	import { Toaster } from '$lib/components/ui/sonner';
	import * as Tooltip from '$lib/components/ui/tooltip';
	import * as Resizable from '$lib/components/ui/resizable';
	import * as Dialog from '$lib/components/ui/dialog';
	import TopBar from '$lib/components/app/TopBar.svelte';
	import Rail from '$lib/components/app/Rail.svelte';
	import FilesPanel from '$lib/components/app/FilesPanel.svelte';
	import SearchPanel from '$lib/components/app/SearchPanel.svelte';
	import OutlinePanel from '$lib/components/app/OutlinePanel.svelte';
	import ProblemsPanel from '$lib/components/app/ProblemsPanel.svelte';
	import EditorToolbar from '$lib/components/app/EditorToolbar.svelte';
	import PreviewToolbar from '$lib/components/app/PreviewToolbar.svelte';
	import Editor from '$lib/components/app/Editor.svelte';
	import FileViewer from '$lib/components/app/FileViewer.svelte';
	import Preview from '$lib/components/app/Preview.svelte';
	import Welcome from '$lib/components/app/Welcome.svelte';
	import Logo from '$lib/components/app/Logo.svelte';
	import PromptDialog from '$lib/components/app/PromptDialog.svelte';
	import SettingsDialog from '$lib/components/app/SettingsDialog.svelte';
	import CircleX from '@lucide/svelte/icons/circle-x';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import { app } from '$lib/state/app.svelte';
	import { openFolder } from '$lib/state/actions';
	import { isText } from '$lib/fs/project';

	let settingsOpen = $state(false);
	let aboutOpen = $state(false);

	function onKey(e: KeyboardEvent) {
		const mod = e.ctrlKey || e.metaKey;
		if (!mod) return;
		if (e.key.toLowerCase() === 'o') {
			e.preventDefault();
			openFolder();
		} else if (e.key.toLowerCase() === 's') {
			e.preventDefault();
			if (e.shiftKey) app.saveAll();
			else app.save();
		} else if (e.key.toLowerCase() === 'e' && e.shiftKey) {
			e.preventDefault();
			app.exportPdf();
		}
	}

	const firstError = $derived(app.diagnostics.find((d) => d.severity === 'error') ?? app.diagnostics[0]);
</script>

<svelte:window onkeydown={onKey} />

<Tooltip.Provider delayDuration={400}>
	<div class="bg-sidebar flex h-full flex-col">
		<TopBar onSettings={() => (settingsOpen = true)} onAbout={() => (aboutOpen = true)} />
		<div class="flex min-h-0 flex-1">
			<Rail onSettings={() => (settingsOpen = true)} />
			<main class="bg-background min-w-0 flex-1 overflow-hidden">
				{#if !app.project}
					<Welcome />
				{:else}
					<Resizable.PaneGroup direction="horizontal" autoSaveId="typst-local-layout">
						{#if app.settings.showFiles}
							<Resizable.Pane id="side" order={1} defaultSize={18} minSize={12} maxSize={40} class="bg-sidebar/60">
								{#if app.sidePanel === 'search'}<SearchPanel />
								{:else if app.sidePanel === 'outline'}<OutlinePanel />
								{:else if app.sidePanel === 'problems'}<ProblemsPanel />
								{:else}<FilesPanel />{/if}
							</Resizable.Pane>
							<Resizable.Handle />
						{/if}
						<Resizable.Pane id="editor" order={2} defaultSize={41} minSize={20}>
							<div class="flex h-full flex-col">
								<EditorToolbar />
								<div class="min-h-0 flex-1 border-t">
									{#if app.activePath && isText(app.activePath)}
										<Editor path={app.activePath} />
									{:else if app.activePath}
										<FileViewer path={app.activePath} />
									{:else}
										<div class="text-muted-foreground flex h-full items-center justify-center text-sm">Select a file to edit.</div>
									{/if}
								</div>
								<footer class="bg-sidebar text-muted-foreground flex h-6 shrink-0 items-center gap-3 overflow-hidden border-t px-3 font-mono text-[10.5px] whitespace-nowrap">
									{#if app.errorCount}
										<button class="flex min-w-0 items-center gap-1 text-rose-600" onclick={() => firstError && app.revealDiagnostic(firstError)}>
											<CircleX class="size-3 shrink-0" /> {app.errorCount}
											<span class="truncate">{firstError?.message}</span>
										</button>
									{:else if app.warningCount}
										<button class="flex min-w-0 items-center gap-1 text-amber-600" onclick={() => firstError && app.revealDiagnostic(firstError)}>
											<TriangleAlert class="size-3 shrink-0" /> {app.warningCount}
											<span class="truncate">{firstError?.message}</span>
										</button>
									{:else}
										<span class="flex items-center gap-1"><CircleCheck class="size-3 text-emerald-600" /> No problems</span>
									{/if}
									<span class="flex-1"></span>
									{#if app.activePath && app.dirty.has(app.activePath)}<span>Unsaved</span>{:else if app.activePath}<span>Saved</span>{/if}
									<span class="tabular-nums">Ln {app.cursor.line}, Col {app.cursor.col}</span>
								</footer>
							</div>
						</Resizable.Pane>
						{#if app.settings.showPreview}
							<Resizable.Handle />
							<Resizable.Pane id="preview" order={3} defaultSize={41} minSize={20}>
								<div class="flex h-full flex-col">
									<PreviewToolbar />
									<div class="min-h-0 flex-1 border-t"><Preview /></div>
								</div>
							</Resizable.Pane>
						{/if}
					</Resizable.PaneGroup>
				{/if}
			</main>
		</div>
	</div>
	<PromptDialog />
	<SettingsDialog bind:open={settingsOpen} />
	<Dialog.Root bind:open={aboutOpen}>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title class="flex items-center gap-2"><Logo size={18} /> Galley</Dialog.Title>
				<Dialog.Description class="space-y-2">
					<span class="block">A local-first editor for Typst documents. It edits folders on your disk through the File System Access API and compiles in the browser with the open-source Typst compiler (WebAssembly).</span>
					<span class="block text-xs">Independent project; not affiliated with or endorsed by Typst GmbH. "Typst" is a trademark of its respective owner.</span>
				</Dialog.Description>
			</Dialog.Header>
		</Dialog.Content>
	</Dialog.Root>
	<Toaster position="bottom-right" richColors />
</Tooltip.Provider>
