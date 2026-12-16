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
		/* A line: the bullet in the indent, the text beside it. The bullet's
		   column is one insertion symbol wider than the indent, which puts
		   the bullet above the middle of a symbol that starts one half
		   indent in: the place of the guide line of an outline nested
		   below it. */
		.pg-outline-children > .node-paragraph {
			display: grid;
			grid-template-columns:
				calc(var(--pg-indent) + var(--node-caret-symbol-size, 5px))
				minmax(0, 1fr);
			align-items: baseline;
		}
		.pg-outline-children > .node-paragraph::before {
			content: '•';
			justify-self: center;
			color: color-mix(in oklch, currentColor 45%, transparent);
		}
		/* A nested outline starts half an indent in, and so do its gap
		   lines: a whole number of pixels and of the 6px dashes of a gap
		   line, so lines of two levels on one seam draw the same dashes.
		   Its guide line runs through the middle of a symbol at the start
		   of those lines, below the bullet of the line before it. The
		   indent of its own lines is padding inside each line. */
		.pg-outline-children > .pg-outline > .pg-outline-children {
			margin-inline-start: calc(var(--pg-indent) / 2);
			background: linear-gradient(var(--border), var(--border)) no-repeat;
			background-size: 1px 100%;
			background-position: left calc((var(--node-caret-symbol-size, 5px) - 1px) / 2) top 0;
		}
		.pg-outline-children > .pg-outline > .pg-outline-children:dir(rtl) {
			background-position: right calc((var(--node-caret-symbol-size, 5px) - 1px) / 2) top 0;
		}
		.pg-outline-children .pg-outline-children > .node-paragraph {
			padding-inline-start: calc(var(--pg-indent) / 2);
		}
		/* From the second level on, the line before it is indented too */
		.pg-outline-children .pg-outline-children > .pg-outline > .pg-outline-children {
			margin-inline-start: var(--pg-indent);
		}
	}
</style>
