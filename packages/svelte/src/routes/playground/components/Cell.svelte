<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-cell">
	<TextProperty class="pg-cell-text" path={[...path, 'content']} placeholder="Cell" />
</Node>

<style>
	:global {
		.pg-cell {
			padding: var(--s-6) var(--s-4);
			border: 1px solid var(--border);
			border-radius: var(--s-1);
		}
		.pg-cell-text {
			margin: 0;
		}
	}
</style>
