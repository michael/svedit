<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Class 6, a visually merged sequence. A spine runs through every event,
	 * from the first dot to the last; each event draws its own stretch of it
	 * (Event.svelte), so it ends on the dots however many events there are.
	 * Two things keep the gap chrome off the spine: the event's anchor sits
	 * on its text column (primitive A, Event.svelte), so gaps, markers and the
	 * caret span the text column only; and the marker tokens make the line
	 * quieter. A node array must stay `position: static` (a positioned array
	 * would be the containing block of its own gap chrome, whose anchors then
	 * fail), so a wrapper carries the block padding. Positioned, it is the
	 * containing block of the gap chrome, and the edge gaps clamp to it.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<div class="pg-timeline-rail">
		<NodeArrayProperty class="pg-timeline" path={[...path, 'events']} />
	</div>
</Node>

<style>
	:global {
		.pg-timeline-rail {
			--date-column: 5rem;
			/* One colour and one centre line for the spine and its dots. */
			--pg-spine: color-mix(in oklch, var(--foreground) 45%, var(--background));
			--pg-spine-width: 2px;
			--pg-dot: 9px;
			/* Room for the dot between the date and the text. */
			--pg-gutter: 1.75rem;
			position: relative;
			padding-block: var(--node-caret-edge-gap, 24px);
		}
		.pg-timeline {
			--row: 0;
			display: grid;
			grid-template-columns: var(--date-column) 1fr;
			column-gap: var(--pg-gutter);
			/* Marker tokens: a quiet dashed line in the accent colour. */
			--node-caret-gap-color: color-mix(in oklch, var(--accent) 50%, transparent);
		}
	}
</style>
