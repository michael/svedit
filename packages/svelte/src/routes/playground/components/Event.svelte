<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<!--
	The dot on the spine is a pseudo-element of the date's wrapper: an empty
	element with a box inside the editable tree is a caret stop, which sent
	ArrowUp from the body into it. Pseudo-elements are never caret stops.
-->
<Node {path} class="pg-event">
	<div class="pg-event-date-wrap">
		<TextProperty class="pg-event-date" path={[...path, 'date']} placeholder="Year" />
	</div>
	<!-- Svedit's property elements carry their own anchor names inline, so the
	     node's anchor goes on a plain wrapper, never on the TextProperty. -->
	<div class="pg-event-body">
		<TextProperty class="pg-event-text" path={[...path, 'content']} placeholder="What happened" />
	</div>
</Node>

<style>
	:global {
		.pg-event {
			grid-column: 1 / -1;
			display: grid;
			grid-template-columns: subgrid;
			padding-block: var(--s-3);
			/* The event's stretch of the spine, in the middle of the gutter:
			   through the whole event, but from the dot down in the first
			   event and down to the dot in the last, so the spine starts and
			   ends on a dot. The dot sits in the middle of the first line. */
			--_dot-y: calc(var(--s-3) + 0.5lh);
			--_spine-x: calc(var(--date-column) + var(--pg-gutter) / 2 - var(--pg-spine-width) / 2);
			background: linear-gradient(var(--pg-spine), var(--pg-spine)) no-repeat;
			background-position: left var(--_spine-x) top 0;
			background-size: var(--pg-spine-width) 100%;
		}
		.pg-event:nth-child(1 of [data-type='node']) {
			background-position: left var(--_spine-x) bottom 0;
			background-size: var(--pg-spine-width) calc(100% - var(--_dot-y));
		}
		/* Right to left, the date column and the spine are on the right */
		.pg-event:dir(rtl) {
			background-position: right var(--_spine-x) top 0;
		}
		.pg-event:dir(rtl):nth-child(1 of [data-type='node']) {
			background-position: right var(--_spine-x) bottom 0;
		}
		.pg-event:nth-last-child(1 of [data-type='node']) {
			background-size: var(--pg-spine-width) var(--_dot-y);
		}
		.pg-event:nth-child(1 of [data-type='node']):nth-last-child(1 of [data-type='node']) {
			background: none;
		}
		/* Primitive A: the text column is where the event takes part in the
		   flow; the date sits in the margin like a sidenote's marker. */
		.pg-event {
			anchor-name: var(--node-box);
		}
		.pg-event > .pg-event-body {
			anchor-name: var(--node-anchor);
		}
		.pg-event-date-wrap {
			grid-column: 1;
			grid-row: 1;
			display: grid;
		}
		.pg-event-date-wrap > * {
			grid-area: 1 / 1;
		}
		.pg-event-date {
			margin: 0;
			text-align: end;
			font-variant-numeric: tabular-nums;
			opacity: 0.7;
		}
		/* The dot shares the date's cell and hangs over the gutter, centred on
		   the spine. No positioning, no element. */
		.pg-event-date-wrap::after {
			content: '';
			grid-area: 1 / 1;
			justify-self: end;
			align-self: start;
			width: var(--pg-dot);
			height: var(--pg-dot);
			margin-block-start: calc((1lh - var(--pg-dot)) / 2);
			margin-inline-end: calc(-1 * var(--pg-gutter) / 2 - var(--pg-dot) / 2);
			border-radius: 50%;
			background: var(--pg-spine);
			pointer-events: none;
		}
		.pg-event-body {
			grid-column: 2;
			grid-row: 1;
		}
		.pg-event-text {
			margin: 0;
		}
	}
</style>
