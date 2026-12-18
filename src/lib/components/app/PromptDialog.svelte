<script lang="ts">
	import * as Dialog from '$lib/components/ui/dialog';
	import { Button } from '$lib/components/ui/button';
	import { Input } from '$lib/components/ui/input';
	import { prompt } from '$lib/state/prompt.svelte';

	let value = $state('');
	$effect(() => {
		if (prompt.req) value = prompt.req.value ?? '';
	});
	function submit(e?: Event) {
		e?.preventDefault();
		if (!prompt.req) return;
		if (!prompt.req.confirm && !value.trim()) return;
		prompt.close(prompt.req.confirm ? 'ok' : value.trim());
	}
</script>

<Dialog.Root open={!!prompt.req} onOpenChange={(o) => !o && prompt.close(null)}>
	<Dialog.Content class="sm:max-w-md">
		<form onsubmit={submit} class="space-y-4">
			<Dialog.Header>
				<Dialog.Title>{prompt.req?.title}</Dialog.Title>
				{#if prompt.req?.description}<Dialog.Description>{prompt.req.description}</Dialog.Description>{/if}
			</Dialog.Header>
			{#if prompt.req && !prompt.req.confirm}
				<!-- svelte-ignore a11y_autofocus -->
				<Input bind:value autofocus onfocus={(e) => {
					const t = e.currentTarget as HTMLInputElement;
					const dot = t.value.lastIndexOf('.');
					t.setSelectionRange(0, dot > 0 ? dot : t.value.length);
				}} />
			{/if}
			<Dialog.Footer>
				<Button variant="outline" onclick={() => prompt.close(null)}>Cancel</Button>
				<Button type="submit" variant={prompt.req?.destructive ? 'destructive' : 'default'}>{prompt.req?.okLabel ?? 'OK'}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>
