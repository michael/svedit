<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-chip">
	<TextProperty class="pg-chip-text" path={[...path, 'content']} placeholder="tag" />
</Node>

<style>
	:global {
		.pg-chip {
			padding: 2px var(--s-3);
			border-radius: 999px;
			border: 1px solid var(--border);
			background: color-mix(in oklch, var(--background) 96%, var(--foreground));
		}
		.pg-chip-text {
			margin: 0;
			font-size: 0.9em;
		}
	}
</style>
