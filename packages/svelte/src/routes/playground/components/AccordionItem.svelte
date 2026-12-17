<script lang="ts">
	import { Node, NodeArrayProperty, TextProperty } from 'svedit';
	import type { DocumentPath, SveditContext } from 'svedit';
	import { getContext } from 'svelte';

	const svedit = getContext<SveditContext>('svedit');
	let { path }: { path: DocumentPath } = $props();
	// While editing, a click in the summary places the caret and the selection
	// decides what is open: it must not toggle the details as well.
	function keep_open_state(event: MouseEvent) {
		if (svedit.editable) event.preventDefault();
	}
</script>

<!--
	The item is a <details>: in view mode the browser opens and closes it, and
	find in page opens a closed one on a match. In edit mode the selection
	opens it too (see the rule below).
-->
<Node {path} tag="details" class="pg-accordion-item">
	<summary class="pg-accordion-question" onclick={keep_open_state}>
		<div class="pg-accordion-q-wrap">
			<TextProperty class="pg-accordion-q" path={[...path, 'question']} placeholder="Question" />
		</div>
	</summary>
	<div class="pg-accordion-answer">
		<NodeArrayProperty class="pg-accordion-content" path={[...path, 'answer']} />
	</div>
</Node>

<style>
	:global {
		/* Items sit in the body directly: consecutive items close the body's
		   gap between them and read as one accordion. The stroke between two
		   items is half a pixel at the end of the first and half at the start
		   of the second, so it is centred on the seam, where the gap line of
		   the node gap between them lies. The run's outer edges take a whole
		   pixel. */
		.pg-accordion-item {
			--_top: 0.5px;
			--_bottom: 0.5px;
			background:
				linear-gradient(var(--border), var(--border)) top / 100% var(--_top) no-repeat,
				linear-gradient(var(--border), var(--border)) bottom / 100% var(--_bottom) no-repeat;
		}
		.pg-accordion-item + .node-gap + .pg-accordion-item {
			margin-block-start: calc(-1 * var(--pg-body-gap, 0px));
		}
		.pg-accordion-item:not(.pg-accordion-item + .node-gap + .pg-accordion-item) {
			--_top: 1px;
		}
		.pg-accordion-item:not(:has(+ .node-gap + .pg-accordion-item)) {
			--_bottom: 1px;
		}
		/* Flex, not list-item: no disclosure marker of the browser's, a
		   chevron of its own after the question. */
		.pg-accordion-question {
			display: flex;
			align-items: center;
			gap: var(--s-3);
			padding: var(--s-3) var(--s-2);
		}
		.pg-accordion-q-wrap {
			flex: 1;
			min-width: 0;
		}
		/* The chevron points down while the item is closed and up while it is
		   open, including open by the editing rule below. */
		.pg-accordion-question::after {
			content: '';
			flex: none;
			width: 0.4em;
			height: 0.4em;
			margin-inline-end: var(--s-1);
			/* Physical sides: a drawn shape, the same in both directions */
			border-right: 1.5px solid currentColor;
			border-bottom: 1.5px solid currentColor;
			opacity: 0.55;
			translate: 0 -0.12em;
			rotate: 45deg;
		}
		.pg-accordion-item[open] > .pg-accordion-question::after,
		.svedit.editable
			.pg-accordion-item:is([data-holds-selection], [data-selected], [data-caret-before])
			> .pg-accordion-question::after {
			translate: 0 0.12em;
			rotate: 225deg;
		}
		@media (prefers-reduced-motion: no-preference) {
			.pg-accordion-question::after {
				transition:
					rotate 150ms ease,
					translate 150ms ease;
			}
		}
		.pg-accordion-question::-webkit-details-marker {
			display: none;
		}
		.svedit:not(.editable) .pg-accordion-question {
			cursor: pointer;
		}
		.pg-accordion-q {
			margin: 0;
			font-weight: 600;
		}
		.pg-accordion-answer {
			padding: 0 var(--s-2) var(--s-4);
			--row: 0;
		}
		.pg-accordion-content {
			display: grid;
			row-gap: var(--s-3);
		}
		/* In edit mode, also open while the selection is in the item, the item
		   is selected, or the node caret is in the gap before it. The answer
		   opens below the gap, so the gap stays where it was clicked. The
		   others keep their own state. */
		.svedit.editable
			.pg-accordion-item:is(
				[data-holds-selection],
				[data-selected],
				[data-caret-before]
			)::details-content {
			content-visibility: visible;
		}
	}
</style>
