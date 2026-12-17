<script lang="ts">
	/**
	 * Node component for every node type of the gap_extent fixture: a
	 * table whose rows are row-flow arrays of cells, cells holding a nested
	 * column of texts, and tabs whose reference box is moved to their head.
	 */
	import { getContext } from 'svelte';
	import Node from '../../lib/Node.svelte';
	import NodeArrayProperty from '../../lib/NodeArrayProperty.svelte';
	import TextProperty from '../../lib/TextProperty.svelte';
	import type { DocumentPath, SveditRenderContext } from '../../lib/types.js';

	let { path }: { path: DocumentPath } = $props();
	const svedit = getContext<SveditRenderContext>('svedit');
	let type = $derived(svedit.session.get(path).type);
</script>

{#if type === 'xt_document'}
	<Node {path}>
		<NodeArrayProperty class="xt-body" path={[...path, 'body']} />
	</Node>
{:else if type === 'xt_table'}
	<Node {path}>
		<div class="xt-table">
			<NodeArrayProperty class="xt-rows" path={[...path, 'rows']} />
		</div>
	</Node>
{:else if type === 'xt_row'}
	<Node {path}>
		<NodeArrayProperty class="xt-cells" path={[...path, 'cells']} />
	</Node>
{:else if type === 'xt_cell'}
	<Node {path} class="xt-cell">
		<NodeArrayProperty class="xt-cell-content" path={[...path, 'content']} />
	</Node>
{:else if type === 'xt_text'}
	<Node {path}>
		<TextProperty path={[...path, 'content']} />
	</Node>
{:else if type === 'xt_tab'}
	<Node {path} class="xt-tab">
		<div class="xt-tab-head">
			<TextProperty path={[...path, 'title']} />
		</div>
		<div class="xt-tab-panel"></div>
	</Node>
{/if}

<style>
	:global(.xt-body) {
		--row: 0;
		display: flex;
		flex-direction: column;
		gap: 40px;
		padding: 40px 30px;
	}
	/* The table names itself, and each row of cells spans its column gaps
	   across it */
	:global(.xt-table) {
		anchor-name: --xt-table;
		padding: 12px;
	}
	:global(.xt-rows) {
		--row: 0;
		display: flex;
		flex-direction: column;
		gap: 20px;
	}
	:global(.xt-cells) {
		--row: 1;
		--node-caret-extent: --xt-table;
		display: flex;
		flex-direction: row;
		gap: 24px;
	}
	:global(.xt-cell) {
		width: 120px;
	}
	:global(.xt-cell-content) {
		--row: 0;
		display: flex;
		flex-direction: column;
		gap: 16px;
	}
	/* A tab keeps the box name, its head takes the reference box */
	:global(.xt-tab) {
		anchor-name: var(--node-box);
	}
	:global(.xt-tab > .xt-tab-head) {
		anchor-name: var(--node-anchor);
		margin-left: 60px;
		width: 150px;
	}
	:global(.xt-tab-panel) {
		height: 30px;
	}
</style>
