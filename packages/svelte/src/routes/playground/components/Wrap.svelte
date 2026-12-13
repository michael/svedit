<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Wrapping flex rows with alignment, direction and column count from the
	 * model. Centred and end-aligned rows are the layouts where the leading
	 * edge alone misreads a wrap (the last row's first item can start right of
	 * the previous row's last item); one column per row is the degenerate wrap
	 * where every next item starts exactly where the previous one did; and
	 * two rows run right to left, one by writing direction and one by
	 * flex-direction, which the geometry reads from the first two nodes.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));
</script>

<Node {path}>
	<NodeArrayProperty
		class="pg-wrap {node.mixed ? 'pg-wrap-mixed' : ''}"
		path={[...path, 'cells']}
		style="--columns: {node.columns ?? 3}; --align: {node.align ?? 'start'}; direction: {node.dir ??
			'ltr'}; flex-direction: {node.reverse ? 'row-reverse' : 'row'};"
	/>
</Node>

<style>
	:global {
		.pg-wrap {
			--row: 1;
			display: flex;
			flex-wrap: wrap;
			justify-content: var(--align);
			gap: var(--s-4);
		}
		.pg-wrap > .pg-cell {
			flex: 0 0 calc((100% - (var(--columns) - 1) * var(--s-4)) / var(--columns));
		}
		/* Mixed widths: two narrow, one wide, then narrow. The wide third cell
		   starts left of where the fourth one lands on the next row, centred
		   or end-aligned, so the fourth starts right of the third. */
		.pg-wrap-mixed > .pg-cell {
			flex-basis: calc(var(--w) * 1% - var(--s-4));
			--w: 15;
		}
		.pg-wrap-mixed > .pg-cell:nth-child(3 of [data-type='node']) {
			--w: 60;
		}
	}
</style>
