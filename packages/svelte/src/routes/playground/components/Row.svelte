<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-row">
	<NodeArrayProperty class="pg-row-cells" path={[...path, 'cells']} />
</Node>

<style>
	:global {
		.pg-row {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: subgrid;
		}
		.pg-row-cells {
			--row: 1;
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: subgrid;
		}
		/* One line per column seam. A gap between two cells, or at the
	   table's sides, inserts a whole column (the inserter mirrors the cell
	   into every row), so the caret spans the whole table (its node box,
	   passed down by Table.svelte). Stretched over the table too, the
	   resting marks of all rows would stack on one line, so at rest every
	   row draws its own part of a seam between two cells, with no symbol
	   but the first row's. The lines at the table's two sides are drawn
	   once by the table (Table.svelte): a row's part ends at its cells,
	   and the row gaps would break the line. */
		.pg-row-cells .gap-marker.active {
			--node-caret-extent: var(--pg-table-box);
		}
		.pg-row-cells .gap-marker.gap-mid:not(.active) {
			--node-caret-marker-inset: 0px;
		}
		.pg-row:not(:nth-child(1 of [data-type='node']))
			.pg-row-cells
			.gap-marker.gap-mid:not(.active) {
			--node-caret-symbol-size: 0px;
			--node-caret-symbol-gap: 0px;
		}
		.pg-row-cells .gap-marker.gap-edge:not(.active) {
			display: none;
		}
		@supports (row-rule-inset: 1px) {
			/* The outer rows and cells reach through the table's padding to
			   the frame: edge gaps measure their distance from the first and
			   last node, and would otherwise sit on the frame. */
			.pg-row:nth-child(1 of [data-type='node']) {
				margin-block-start: calc(-1 * var(--pg-pad-block));
				padding-block-start: var(--pg-pad-block);
			}
			.pg-row:nth-last-child(1 of [data-type='node']) {
				margin-block-end: calc(-1 * var(--pg-pad-block));
				padding-block-end: var(--pg-pad-block);
			}
			.pg-row-cells {
				column-rule: 1px solid var(--border);
				/* Up and down to the row lines, which stay unbroken */
				column-rule-inset: calc(-1 * var(--pg-pad-block));
			}
		}
	}
</style>
