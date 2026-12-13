<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Class 5, fixed arity. The schema says one to three chips. With primitive
	 * C the array carries `is-full` at three and `at-min` at one, gaps disappear
	 * when full, and the transaction refuses to insert past the cap or delete
	 * below the floor. Nothing here has to know the numbers.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty class="pg-chips" path={[...path, 'items']} />
</Node>

<style>
	:global {
		.pg-chips {
			--row: 1;
			display: flex;
			flex-wrap: wrap;
			gap: var(--s-2);
			padding: var(--s-2) 0;
		}
	}
</style>
