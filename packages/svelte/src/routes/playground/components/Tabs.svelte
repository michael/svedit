<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Class 1, a split node. Each `tab` child paints its head in row 1 of this
	 * grid and its panel in row 2, through subgrid. The tab's own box therefore
	 * covers the whole set, and the node gaps would collapse onto each other.
	 * Tab.svelte re-points the reference box to the head with two CSS lines,
	 * and points it back at the tab when the strip becomes a stack.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let count = $derived(svedit.session.get(path)?.items?.nodes?.length ?? 0);
</script>

<Node {path}>
	<NodeArrayProperty class="pg-tabs" path={[...path, 'items']} style="--tab-count: {count};" />
</Node>

<style>
	:global {
		.pg-tabs {
			/* The strip flows inline. Panels flip this back to 0 (Tab.svelte). */
			--row: 1;
			display: grid;
			grid-template-columns: repeat(var(--tab-count), max-content) minmax(0, 1fr);
			grid-template-rows: auto auto;
		}
		/* The hairline the heads sit on, drawn as a grid item across row 1. */
		.pg-tabs::after {
			content: '';
			grid-area: 1 / 1 / 2 / -1;
			border-block-end: 1px solid var(--border);
			pointer-events: none;
		}

		/* Narrow: the tabs stack and behave like an accordion. Column flow,
		   and the hairline goes. Tab.svelte moves the anchor. */
		@media (max-width: 48rem) {
			.pg-tabs {
				--row: 0;
				display: block;
			}
			.pg-tabs::after {
				display: none;
			}
		}
	}
</style>
