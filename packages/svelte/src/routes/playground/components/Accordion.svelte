<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Class 3, hidden nested arrays. Each item's answer is a node array that is
	 * collapsed until the item is opened, in view mode as a <details> and in edit
	 * mode by the selection landing inside it.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty class="pg-accordion" path={[...path, 'items']} />
</Node>

<style>
	:global {
		.pg-accordion {
			--row: 0;
			display: flex;
			flex-direction: column;
			border-block-start: 1px solid var(--border);
		}
	}
</style>
