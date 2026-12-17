<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import { getContext } from 'svelte';
	import type { SveditContext } from 'svedit';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let type = $derived(svedit.session.get(path)?.type);
</script>

<Node {path}>
	{#if type === 'heading'}
		<TextProperty
			tag="h2"
			class="heading2 pg-text"
			path={[...path, 'content']}
			placeholder="Heading"
		/>
	{:else if type === 'list_item'}
		<TextProperty
			tag="p"
			class="body pg-text pg-list-item"
			path={[...path, 'content']}
			placeholder="List item"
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

	:global(.pg-list-item) {
		display: list-item;
		list-style: disc outside;
		margin-inline-start: 1.25em;
	}
</style>
