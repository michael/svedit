<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	// The scroll-marker and scroll-button rules live in a plain stylesheet:
	// svelte-check's CSS service does not know these properties yet.
	import './carousel.css';

	/**
	 * Class 3, one visible at a time, the CSS-native way: a scroll-snap row
	 * whose dots and arrows are ::scroll-marker and ::scroll-button
	 * pseudo-elements (Chrome 135+). Nothing is added to the DOM, so nothing
	 * becomes a caret stop. Every slide keeps its box, so the node gaps sit on
	 * the seams and scroll with the slides; scroll padding lets the neighbours
	 * peek in, which puts the seams of the shown slide on screen. Placing the
	 * caret in a slide scrolls it into view, so the selection needs no rule.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<!-- The frame is the containing block the scroll buttons position in. -->
<Node {path}>
	<div class="pg-carousel-frame">
		<NodeArrayProperty class="pg-carousel" path={[...path, 'slides']} />
	</div>
</Node>

<style>
	:global {
		/* Positioned so it is the containing block of the scroll buttons; the
		   array's edge gaps then clamp to it, which its peek padding allows. */
		.pg-carousel-frame {
			position: relative;
		}
		.pg-carousel {
			--row: 1;
			--peek: var(--s-6);
			display: flex;
			gap: var(--s-4);
			overflow-x: auto;
			scroll-snap-type: x mandatory;
			scroll-padding-inline: var(--peek);
			padding-inline: var(--peek);
			padding-block: var(--s-3) var(--s-8);
			overscroll-behavior-x: contain;
			scrollbar-width: none;
		}
	}
</style>
