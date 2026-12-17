<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Class 4, a table. Rows are a column-flow array; each row's cells are a
	 * row-flow array laid into the table's columns through two levels of
	 * subgrid. Cell gaps of all rows line up at the same offsets, so together
	 * they read as one column insertion point; the cell inserter makes that
	 * true in the model by inserting into every row. The column count comes
	 * from the first row.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let rows = $derived<string[]>(svedit.session.get(path)?.rows?.nodes ?? []);
	let columns = $derived(
		rows.length ? (svedit.session.get(rows[0])?.cells?.nodes?.length ?? 1) : 1
	);
</script>

<!-- The table names its own box and the frame passes that name down for every
     column gap to span (--node-caret-extent, Row.svelte). Its own name, not one
     shared by all tables: the browser resolves an anchor against every element
     that carries its name, which is quadratic with many tables on a page. -->
<Node {path} class="pg-table-node">
	<div class="pg-table-frame">
		<NodeArrayProperty class="pg-table" path={[...path, 'rows']} style="--cols: {columns};" />
	</div>
</Node>

<style>
	:global {
		.pg-table-node {
			anchor-name: var(--node-anchor), var(--node-box);
		}
		.pg-table-frame {
			--pg-table-box: var(--node-box);
		}
		/* The insertion lines at the table's two sides, where a column is
		   added before the first or after the last one: one line each, the
		   height of the table, where the rows' own marks would be one piece
		   per row (Row.svelte). Anchored to the table's box like the gap
		   chrome, so the frame and the array stay unpositioned; the rows'
		   gaps stay the hit areas. */
		.svedit.editable .pg-table-frame::before,
		.svedit.editable .pg-table-frame::after {
			content: '';
			position: absolute;
			position-anchor: var(--pg-table-box);
			top: anchor(top);
			bottom: anchor(bottom);
			width: 1px;
			pointer-events: none;
			/* Dots, the pattern of the cells' own lines two levels in: one 3px
			   tile of a plain gradient, repeated (Firefox paints no
			   repeating-linear-gradient whose colour is not opaque). */
			background-image: linear-gradient(
				180deg,
				var(--node-caret-gap-color, var(--editing-stroke)) 0 1px,
				transparent 1px 3px
			);
			background-size: 1px 3px;
		}
		/* On the lines the column caret takes there: the middle of the rows'
		   edge gaps, which measure from the outer cells. */
		.svedit.editable .pg-table-frame::before {
			left: calc(anchor(left) - 7.5px);
		}
		.svedit.editable .pg-table-frame::after {
			left: calc(anchor(right) + 5px);
		}
		/* Right to left, the start side is on the right: the same lines, mirrored */
		.svedit.editable .pg-table-frame:dir(rtl)::before {
			left: calc(anchor(right) + 6.5px);
		}
		.svedit.editable .pg-table-frame:dir(rtl)::after {
			left: calc(anchor(left) - 6px);
		}
		.pg-table {
			--row: 0;
			display: grid;
			grid-template-columns: repeat(var(--cols), minmax(6rem, 1fr));
			border-block-start: 1px solid var(--border);
			border-inline-start: 1px solid var(--border);
		}
		/* With gap decorations the whitespace between rows and cells is a real
		   gap, owned by the array, so a click there lands on the array (a node
		   caret) and not in a cell's text. The gap takes half of a cell's
		   padding and the line is drawn in its middle. Without gap decorations the cells keep their borders. */
		@supports (row-rule-inset: 1px) {
			.pg-table {
				--pg-pad-block: calc(var(--s-2) / 2);
				--pg-pad-inline: calc(var(--s-3) / 2);
				/* A cell's minimum width, less the column gap beside it */
				grid-template-columns: repeat(var(--cols), minmax(calc(6rem - var(--s-3) - 1px), 1fr));
				border: 1px solid var(--border);
				padding: var(--pg-pad-block) var(--pg-pad-inline);
				row-gap: calc(var(--s-2) + 1px);
				column-gap: calc(var(--s-3) + 1px);
				row-rule: 1px solid var(--border);
				/* Out to the frame, through the table's inline padding */
				row-rule-inset: calc(-1 * var(--pg-pad-inline));
			}
		}
	}
</style>
