<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty class="playground-body" path={[...path, 'body']} />
</Node>

<style>
	:global {
		.playground-body {
			--row: 0;
			display: grid;
			grid-template-columns: 1fr;
			--pg-body-gap: var(--s-6);
			row-gap: var(--pg-body-gap);
			max-width: 72rem;
			margin-inline: auto;
			padding: var(--s-10) var(--s-6) 40vh;
		}
	}
</style>
