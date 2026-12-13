<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import { getContext } from 'svelte';
	import type { SveditContext } from 'svedit';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let is_heading = $derived(svedit.session.get(path)?.type === 'heading');
</script>

<Node {path}>
	{#if is_heading}
		<TextProperty
			tag="h2"
			class="heading2 pg-text"
			path={[...path, 'content']}
			placeholder="Heading"
		/>
	{:else}
		<TextProperty
			tag="p"
			class="body pg-text"
			path={[...path, 'content']}
			placeholder="Paragraph"
		/>
	{/if}
</Node>

<style>
	:global(.pg-text) {
		margin: 0;
	}
</style>
