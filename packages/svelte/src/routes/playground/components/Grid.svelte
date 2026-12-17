<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Control case. A three-column grid that wraps, with a visible column and
	 * row gap. This is the layout the row-mode formulas were written for; it
	 * must keep working exactly as before after every change to them.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty class="pg-grid" path={[...path, 'cells']} />
</Node>

<style>
	:global {
		.pg-grid {
			--row: 1;
			display: grid;
			grid-template-columns: repeat(3, 1fr);
			gap: var(--s-4);
		}
	}
</style>
