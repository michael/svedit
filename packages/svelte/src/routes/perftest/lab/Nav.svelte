<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	// A row of buttons; LabPage mounts it twice, from `header` and `footer`.
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="lab-nav">
	<NodeArrayProperty class="lab-nav-items" path={[...path, 'items']} />
</Node>

<style>
	:global {
		.lab-nav {
			padding: var(--s-4) 0;
		}
		.lab-nav-items {
			--row: 1;
			display: flex;
			flex-wrap: wrap;
			gap: var(--s-2);
		}
	}
</style>
