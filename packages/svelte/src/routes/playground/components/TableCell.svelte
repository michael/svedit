<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	// A block, not a text node: Enter must not split a cell into two cells.
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-table-cell">
	<TextProperty class="pg-table-cell-text" path={[...path, 'content']} placeholder="" />
</Node>

<style>
	:global {
		.pg-table-cell {
			padding: var(--s-2) var(--s-3);
			border-block-end: 1px solid var(--border);
			border-inline-end: 1px solid var(--border);
		}
		.pg-row:nth-child(1 of [data-type='node']) .pg-table-cell {
			font-weight: 600;
			background: color-mix(in oklch, var(--background) 96%, var(--foreground));
		}
		.pg-table-cell-text {
			margin: 0;
		}
		@supports (row-rule-inset: 1px) {
			.pg-table-cell {
				padding: var(--pg-pad-block) var(--pg-pad-inline);
				border: 0;
			}
			.pg-table-cell:nth-child(1 of [data-type='node']) {
				margin-inline-start: calc(-1 * var(--pg-pad-inline));
				padding-inline-start: var(--s-3);
			}
			.pg-table-cell:nth-last-child(1 of [data-type='node']) {
				margin-inline-end: calc(-1 * var(--pg-pad-inline));
				padding-inline-end: var(--s-3);
			}
			/* The head row's fill moves to the row and reaches out to the lines
			   around it (an outset border image takes no space) */
			.pg-row:nth-child(1 of [data-type='node']) .pg-table-cell {
				background: none;
			}
			.pg-row:nth-child(1 of [data-type='node']) {
				border-image: conic-gradient(
						color-mix(in oklch, var(--background) 96%, var(--foreground)) 0 0
					)
					fill 0 / 0 / 0 var(--pg-pad-inline) var(--pg-pad-block);
			}
		}
	}
</style>
