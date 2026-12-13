<script lang="ts">
	/**
	 * Node component for every node type of the nesting fixture
	 * (demo-shared, nesting_fixture.ts).
	 */
	import { getContext } from 'svelte';
	import '@svedit/demo-shared/src/nesting_fixture.css';
	import Node from '../../lib/Node.svelte';
	import NodeArrayProperty from '../../lib/NodeArrayProperty.svelte';
	import TextProperty from '../../lib/TextProperty.svelte';
	import type { DocumentPath, SveditContext } from '../../lib/types.js';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));
	let type = $derived(node.type);
</script>

{#if type === 'nf_page'}
	<Node {path}>
		<NodeArrayProperty class="nf-body" path={[...path, 'body']} />
	</Node>
{:else if type === 'nf_text'}
	<Node {path}>
		<TextProperty tag="p" class="nf-text-content" path={[...path, 'content']} />
	</Node>
{:else if type === 'nf_section'}
	<Node {path} class="nf-section">
		<NodeArrayProperty class="nf-section-children" path={[...path, 'children']} />
	</Node>
{:else if type === 'nf_table'}
	<Node {path}>
		<NodeArrayProperty class="nf-rows" path={[...path, 'rows']} />
	</Node>
{:else if type === 'nf_row'}
	<Node {path}>
		<NodeArrayProperty class="nf-cells" path={[...path, 'cells']} />
	</Node>
{:else if type === 'nf_cell'}
	<Node {path} class="nf-cell">
		<TextProperty class="nf-cell-content" path={[...path, 'content']} />
	</Node>
{:else if type === 'nf_wrap'}
	<Node {path}>
		<NodeArrayProperty
			class="nf-wrap"
			path={[...path, 'tiles']}
			style="--nf-columns: {node.columns ?? 3};"
		/>
	</Node>
{:else if type === 'nf_tile'}
	<Node {path} class="nf-tile">
		<TextProperty class="nf-tile-content" path={[...path, 'content']} />
	</Node>
{:else if type === 'nf_deck'}
	<Node {path}>
		<NodeArrayProperty class="nf-deck" path={[...path, 'cards']} />
	</Node>
{:else if type === 'nf_card'}
	<Node {path} class="nf-card" data-select="node">
		<TextProperty class="nf-card-title" path={[...path, 'title']} />
	</Node>
{:else if type === 'nf_list'}
	<Node {path}>
		<NodeArrayProperty class="nf-list" path={[...path, 'items']} />
	</Node>
{:else}
	<Node {path} class="nf-item">
		<TextProperty class="nf-item-question" path={[...path, 'question']} />
		<NodeArrayProperty class="nf-item-answer" path={[...path, 'answer']} />
	</Node>
{/if}
