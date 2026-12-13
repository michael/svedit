<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Class 5, slots. `media` holds at most one card and `caption` exactly one
	 * paragraph. Both are ordinary node arrays, so the single node can be
	 * selected, deleted (media), replaced by paste, undone, without any
	 * on/off wiring in the component. The schema carries the numbers.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-hero">
	<NodeArrayProperty class="pg-hero-media" path={[...path, 'media']} />
	<NodeArrayProperty class="pg-hero-caption" path={[...path, 'caption']} />
</Node>

<style>
	:global {
		.pg-hero {
			display: grid;
			gap: var(--s-3);
			padding: var(--s-4);
			border: 1px solid var(--border);
			border-radius: var(--s-2);
		}
		/* Column flow for the chrome although the band is a flex row: with one
		   node there is no row to speak of, and the empty-slot marker then
		   fills the placeholder instead of a 24px sliver at its start. */
		.pg-hero-media {
			--row: 0;
			display: flex;
			min-height: 4rem;
		}
		/* The empty slot is a visible band the placeholder gap fills. */
		.pg-hero-media > .empty-node-placeholder {
			flex: 1;
			min-height: 6rem;
		}
		.pg-hero-caption {
			--row: 0;
			display: grid;
		}
		.pg-hero-caption .pg-text {
			font-style: italic;
			opacity: 0.8;
		}
	}
</style>
