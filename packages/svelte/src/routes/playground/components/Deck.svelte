<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	/**
	 * Class 2, overlapping items in a row. Cards fan with a negative margin, so
	 * the "between" two neighbours is negative. The row math places the gap on
	 * the visible seam (the next card's left edge) and reads the overlap as
	 * one row, not as a line wrap. With `fan`, the cards also rotate: class 7,
	 * transformed items, where anchor() reads the untransformed boxes.
	 */
	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let fan = $derived(!!svedit.session.get(path)?.fan);
</script>

<Node {path}>
	<NodeArrayProperty class="pg-deck {fan ? 'pg-deck-fan' : ''}" path={[...path, 'cards']} />
</Node>

<style>
	:global {
		.pg-deck {
			--row: 1;
			display: flex;
			align-items: flex-end;
			padding: var(--s-6) var(--s-10) var(--s-4);
		}
		/* The overlap under test. Intentionally a margin on the node itself. */
		.pg-deck > .pg-card:not(:nth-child(1 of [data-type='node'])) {
			margin-inline-start: -3rem;
		}
		.pg-deck-fan {
			padding-block-start: var(--s-10);
		}
		.pg-deck-fan > .pg-card {
			rotate: calc((var(--i) - 1.5) * 9deg);
			transform-origin: 50% 140%;
		}
	}
</style>
