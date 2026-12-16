<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Class 2 in column flow: cards shingled top to bottom with a negative
	 * block margin. The column math has no wrap logic; it only has to put the
	 * gap on the seam, the top edge of the card in front.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty class="pg-stack" path={[...path, 'cards']} />
</Node>

<style>
	:global {
		.pg-stack {
			--row: 0;
			display: flex;
			flex-direction: column;
			align-items: flex-start;
			padding: var(--s-4) var(--s-10);
		}
		.pg-stack > .pg-card:not(:nth-child(1 of [data-type='node'])) {
			margin-block-start: -8rem;
		}
		.pg-stack > .pg-card[data-holds-selection] {
			translate: 0.5rem 0;
		}
		.pg-stack > .pg-card[data-holds-selection]:dir(rtl) {
			translate: -0.5rem 0;
		}
	}
</style>
