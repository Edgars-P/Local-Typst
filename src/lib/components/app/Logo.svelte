<script lang="ts">
	/** Galley mark: three lines of set type with a proofreader's insertion caret. */
	let { size = 16, class: cls = '' }: { size?: number; class?: string } = $props();
</script>

<svg width={size} height={size} viewBox="0 0 24 24" class={cls} aria-hidden="true">
	<rect x="1" y="1" width="22" height="22" rx="3" fill="var(--brand)" />
	<g stroke="white" stroke-width="2.2" stroke-linecap="round" fill="none">
		<path d="M6 7.5h12" />
		<path d="M6 12h5.5M14.5 12H18" />
		<path d="M6 16.5h8" />
		<path d="M11.2 17.6 13 14.4l1.8 3.2" stroke-width="1.8" stroke-linejoin="round" />
	</g>
</svg>
