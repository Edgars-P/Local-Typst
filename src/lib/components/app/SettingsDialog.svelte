<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog';
	import { Switch } from '$lib/components/ui/switch';
	import { app } from '$lib/state/app.svelte';
	let { open = $bindable(false) }: { open?: boolean } = $props();
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
		<Dialog.Header><Dialog.Title>Settings</Dialog.Title></Dialog.Header>
		<div class="space-y-4 text-sm">
			<label class="flex items-center justify-between">Dark theme <Switch bind:checked={app.settings.dark} /></label>
			<label class="flex items-center justify-between">Auto save to disk <Switch bind:checked={app.settings.autosave} /></label>
			<label class="flex items-center justify-between">Word wrap <Switch bind:checked={app.settings.lineWrap} /></label>
			<label class="flex items-center justify-between">Editor font size
				<input type="number" min="9" max="28" class="bg-background w-20 rounded border px-2 py-1" bind:value={app.settings.fontSize} />
			</label>
			<label class="flex items-center justify-between">Auto save delay (ms)
				<input type="number" min="100" step="100" class="bg-background w-20 rounded border px-2 py-1" bind:value={app.settings.autosaveDelay} />
			</label>
			<label class="flex items-center justify-between">Compile debounce (ms)
				<input type="number" min="0" step="10" class="bg-background w-20 rounded border px-2 py-1" bind:value={app.settings.compileDelay} />
			</label>
			<label class="flex items-center justify-between">Devtools grid step (pt)
				<input type="number" min="2" step="0.5" class="bg-background w-20 rounded border px-2 py-1" bind:value={app.devtools.gridStep} />
			</label>
		</div>
	</Dialog.Content>
</Dialog.Root>
