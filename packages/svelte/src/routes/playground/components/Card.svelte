<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	let node = $derived(svedit.session.get(path));
	let index = $derived(Number(path.at(-1)) || 0);
</script>

<Node {path} class="pg-card" style="--hue: {node.hue ?? 200}; --i: {index};" data-select="node">
	<TextProperty class="pg-card-title" path={[...path, 'title']} placeholder="Card" />
</Node>

<style>
	:global {
		.pg-card {
			flex: 0 0 auto;
			width: 9rem;
			aspect-ratio: 3 / 4;
			padding: var(--s-3);
			border-radius: var(--s-2);
			background: oklch(0.85 0.1 var(--hue));
			border: 1px solid oklch(0.6 0.12 var(--hue));
			box-shadow: 0 6px 18px oklch(0 0 0 / 0.14);
			transition: translate 160ms;
		}
		/* Selection reveals: the card the caret is in comes to the front of
		   its siblings, but stays under the gap hit areas (z-index 1 plus the
		   array's nesting depth, --node-caret-gap-z-index), or the seam
		   between this card and the previous one is unreachable. */
		.pg-card:is([data-holds-selection], [data-selected]) {
			z-index: 1;
			translate: 0 -0.5rem;
		}
		.pg-card-title {
			margin: 0;
			font-weight: 600;
		}
	}
</style>
