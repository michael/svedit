<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * A minimal outliner: every paragraph is a line with a bullet, and a
	 * nested outline hangs under the line before it, one indent in, with a
	 * guide line below that line's bullet. Chrome of its own to judge Svedit's
	 * nesting cues against; Section is the same shape without any.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-outline">
	<NodeArrayProperty class="pg-outline-children" path={[...path, 'children']} />
</Node>

<style>
	:global {
		.pg-outline-children {
			--row: 0;
			--pg-indent: 1.5rem;
			display: grid;
			row-gap: var(--s-2);
		}
		/* A line: the bullet in the indent, the text beside it. */
		.pg-outline-children > .node-paragraph {
			display: grid;
			grid-template-columns: var(--pg-indent) minmax(0, 1fr);
			align-items: baseline;
		}
		.pg-outline-children > .node-paragraph::before {
			content: '•';
			justify-self: center;
			color: color-mix(in oklch, currentColor 45%, transparent);
		}
		/* A nested outline, one indent in: its guide line runs below the
		   bullet of the line before it. */
		.pg-outline-children > .pg-outline {
			margin-inline-start: calc(var(--pg-indent) / 2);
		}
		.pg-outline-children > .pg-outline > .pg-outline-children {
			border-inline-start: 1px solid var(--border);
			padding-inline-start: calc(var(--pg-indent) / 2 - 1px);
		}
	}
</style>
