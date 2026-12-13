<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	/**
	 * Deep nesting without padding, the case for Svedit's own nesting cues.
	 * Nothing here distinguishes a level: no border, no indent, no tint. What
	 * the author sees comes from the library: a frame around every nested
	 * array, the gaps of the one array the selection is in, and the frame of
	 * the array a node caret inserts into in the editing colour. A consumer
	 * that wants a static cue can read `--svedit-depth`, for example
	 * `background: rgb(0 0 0 / calc(var(--svedit-depth) * 3%))`.
	 */
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-section">
	<NodeArrayProperty class="pg-section-children" path={[...path, 'children']} />
</Node>

<style>
	:global {
		.pg-section-children {
			--row: 0;
			display: grid;
			/* Room for an edge gap (--node-caret-edge-gap, 24px) between two
			   flush sections, so a nested array's edge gap does not reach over
			   the next section. */
			row-gap: 28px;
		}
	}
</style>
