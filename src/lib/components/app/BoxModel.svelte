<script lang="ts">
	import { fmt } from '$lib/preview/pages';
	// Chrome-devtools-like nested box diagram (values in pt)
	let {
		outerLabel = 'margin',
		innerLabel = 'padding',
		outer,
		inner = null,
		width,
		height,
	}: {
		outerLabel?: string;
		innerLabel?: string;
		outer: { top: number; right: number; bottom: number; left: number };
		inner?: { top: number; right: number; bottom: number; left: number } | null;
		width: number;
		height: number;
	} = $props();
</script>

<div class="box-model mx-auto w-fit text-[10px] font-mono tabular-nums select-text">
	<div class="relative rounded-sm border border-dashed border-neutral-400 bg-[#f9cc9d] px-6 py-4 text-neutral-800">
		<span class="absolute left-1 top-0.5 font-sans text-[9px] text-neutral-700">{outerLabel}</span>
		<div class="absolute inset-x-0 top-0.5 text-center">{fmt(outer.top)}</div>
		<div class="absolute inset-x-0 bottom-0.5 text-center">{fmt(outer.bottom)}</div>
		<div class="absolute inset-y-0 left-1 flex items-center">{fmt(outer.left)}</div>
		<div class="absolute inset-y-0 right-1 flex items-center">{fmt(outer.right)}</div>
		{#if inner}
			<div class="relative mx-4 my-0 border border-neutral-500 bg-[#c3d08b] px-6 py-4">
				<span class="absolute left-1 top-0.5 font-sans text-[9px] text-neutral-700">{innerLabel}</span>
				<div class="absolute inset-x-0 top-0.5 text-center">{fmt(inner.top)}</div>
				<div class="absolute inset-x-0 bottom-0.5 text-center">{fmt(inner.bottom)}</div>
				<div class="absolute inset-y-0 left-1 flex items-center">{fmt(inner.left)}</div>
				<div class="absolute inset-y-0 right-1 flex items-center">{fmt(inner.right)}</div>
				<div class="mx-3 border border-neutral-500 bg-[#8cb6c0] px-3 py-1.5 text-center whitespace-nowrap">
					{fmt(width)} × {fmt(height)}
				</div>
			</div>
		{:else}
			<div class="mx-4 border border-neutral-500 bg-[#8cb6c0] px-3 py-1.5 text-center whitespace-nowrap">
				{fmt(width)} × {fmt(height)}
			</div>
		{/if}
	</div>
</div>
