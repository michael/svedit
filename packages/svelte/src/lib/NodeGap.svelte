<script module lang="ts">
	// A click sends the hit area to the back, so overlapping gaps take turns
	function cycle_z_index(event: MouseEvent) {
		const el = event.currentTarget as HTMLElement;
		if (el.hasAttribute('data-sent-to-back')) {
			for (const previous of document.querySelectorAll('.svedit-selectable[data-sent-to-back]')) {
				previous.removeAttribute('data-sent-to-back');
			}
		}
		el.setAttribute('data-sent-to-back', '');
	}
</script>

<script lang="ts">
	import { getContext } from 'svelte';
	import { PATH_SEPARATOR } from '@svedit/core';
	import { EMPTY_KEY } from './node_visibility.svelte.js';
	import type {
		DocumentPath,
		NodeArrayRenderContext,
		NodeItemContext,
		SveditRenderContext
	} from './types.js';

	/**
	 * ┌─────────────────────────────────────────────────────────────────┐
	 * │ MUST RULES — do not violate when modifying this file            │
	 * ├─────────────────────────────────────────────────────────────────┤
	 * │ 1. Edge gaps (gap-before at offset 0 / gap-after.last) MUST      │
	 * │    render OUTSIDE the node-array container — they extend into   │
	 * │    the whitespace above/below (column) or left/right (row) of   │
	 * │    the first/last node. They only clamp when the consumer       │
	 * │    explicitly opts in via --node-caret-boundary(-x/-y).         │
	 * │ 2. Gaps MUST NEVER cover nodes. They render in the whitespace   │
	 * │    between nodes (mid gaps) or outside the node array bounds    │
	 * │    (edge gaps). The geometry allows three overlaps; they are    │
	 * │    intended, do not "fix" them:                                 │
	 * │    - A mid gap whose whitespace is narrower than --_gm is       │
	 * │      centred on it and may overlap each neighbour by up to      │
	 * │      --_gm / 2 (touching nodes, zero-gap grids).                │
	 * │    - An edge gap clamped by --node-caret-boundary closer than   │
	 * │      --_eg to its node keeps its size and reaches into the      │
	 * │      node by up to --_eg.                                       │
	 * │    - Edge gaps of a nested array extend outward (rule 1), so    │
	 * │      they may lie over a touching node of the enclosing array.  │
	 * └─────────────────────────────────────────────────────────────────┘
	 *
	 * Invisible keyboard caret selectable and gap hit area, rendered as a
	 * sibling of the nodes inside NodeArrayProperty, so DOM order supports
	 * native drag-to-select across nodes.
	 *
	 * Always present while editable. Anchor positioning is only activated
	 * through `.positioned` for gaps near the viewport (see
	 * node_visibility), since every positioned gap costs anchor resolution
	 * on each layout pass. Row/column flow is detected with var(--row, 1).
	 *
	 * If you override this component via `system_components.node_gap`, also
	 * handle read-only mode by rendering a plain `.node-gap` placeholder, and
	 * honour `full`: a full array (schema max_items) offers no insertion
	 * point, except at a gap holding a node selection endpoint.
	 */
	const svedit = getContext<SveditRenderContext>('svedit');
	// The array's path, items and node selection, shared by its gaps
	const node_array = getContext<NodeArrayRenderContext>('node_array_meta');
	// The item this gap comes before, absent for the trailing and empty-array gaps
	const item = getContext<NodeItemContext | undefined>('node_item');
	let {
		offset,
		count,
		empty = false,
		full = false
	}: {
		array_path: DocumentPath;
		offset: number;
		count: number;
		empty?: boolean;
		/** Whether the array holds its schema's max_items, so the gap offers no insertion point */
		full?: boolean;
	} = $props();

	let is_last = $derived(!item && offset === count);
	// Mid gaps need both adjacent nodes near; edge gaps need their edge node
	// near and at the container edge (scroll-aware, see NodeArrayState.edge).
	// Read by key, so index shifts don't re-evaluate it.
	let positioned = $derived.by(() => {
		if (!svedit.editable) return false;
		const items = node_array.items;
		if (empty) return items.near.has(EMPTY_KEY);
		if (!item) return items.near.has(items.keys.at(-1)!) && items.edge?.last === true;
		const previous = items.prev.get(item.key);
		if (previous === undefined) return false;
		if (previous === null) return items.near.has(item.key) && items.edge?.first === true;
		return items.near.has(previous) && items.near.has(item.key);
	});
	// A gap holding a node selection endpoint is never culled: the browser
	// moves a selection endpoint out of a display:none element on the next
	// drag or shift+click, which pulls the adjacent node into the selection.
	let is_selection_endpoint = $derived.by(() => {
		const selection = node_array.node_selection;
		return !!selection && (selection.anchor_offset === offset || selection.focus_offset === offset);
	});
	// Only gaps with a box need their anchor references. Leaving them out
	// elsewhere spares off-screen gaps a style change when indexes shift.
	let has_box = $derived(positioned || is_selection_endpoint || empty);
	// The node this gap belongs to: the first node for the gap before it, else the previous node
	let owner_anchor = $derived(
		`${node_array.path_str}${PATH_SEPARATOR}${offset === 0 ? 0 : offset - 1}`
	);
	// The last gap also needs the node before the last one, which it must not cover.
	let before_last = $derived(
		is_last && count >= 2 ? `;--_bl:--${node_array.path_str}${PATH_SEPARATOR}${count - 2}` : ''
	);
</script>

{#if svedit.editable}
	<div
		class="node-gap"
		class:gap-before={offset === 0}
		class:gap-after={offset !== 0}
		class:empty
		class:last={is_last}
		class:positioned
		class:full
		class:selection-endpoint={is_selection_endpoint}
		data-type={offset === 0 ? 'gap-before' : 'gap-after'}
		data-gap-array-path={node_array.path_str}
		data-gap-offset={offset}
		style={has_box
			? `--_ref:--${owner_anchor};--_next:--${node_array.path_str}${PATH_SEPARATOR}${offset};--_array:--${node_array.path_str}${before_last}`
			: undefined}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="svedit-selectable"
			style={has_box
				? `anchor-name:--g-${owner_anchor}-${offset === 0 ? 'gap-before' : 'gap-after'}`
				: undefined}
			onpointerdown={cycle_z_index}
		>
			<br />
		</div>
	</div>
{:else}
	<div class="node-gap"></div>
{/if}

<style>
	.node-gap {
		display: contents;
		/* The native browser caret briefly appears inside .svedit-selectable for one frame 
		before the model-driven NodeCaret renders at the correct edge position. 
		Suppressing it here avoids a flash of the native caret. */
		caret-color: transparent;
	}

	/* ------------------------------------------------------------------ */
	/* Un-positioned: no layout box at all                                 */
	/* ------------------------------------------------------------------ */

	/*
	 * display: none is load-bearing for large documents. A zero-size
	 * absolutely-positioned selectable still belongs to the containing
	 * block's out-of-flow list, and the browser lays out EVERY such box
	 * on EVERY layout pass — measured ~430ms per pass at 2000 nodes
	 * (~3500 gaps) in Chrome vs ~23ms with the boxes removed. That cost
	 * hits every keystroke (the per-change reconcile reads a rect for
	 * every node, and selection rendering forces layout), every window
	 * resize frame, and every scroll-triggered layout.
	 *
	 * Off-screen gaps therefore contribute no layout box. DOM structure
	 * stays stable (the .node-gap wrapper and selectable elements remain),
	 * and DOM Ranges may still point into display:none elements, so
	 * programmatic node selections targeting off-screen gaps keep working.
	 * Empty-array gaps are excluded: they must stay clickable/visible even
	 * before reconcile positions them. Gaps holding a node selection
	 * endpoint are excluded too: they keep a 0×0 box so the browser never
	 * moves the selection out of them.
	 */
	:global(.node-gap:not(.positioned):not(.empty):not(.selection-endpoint) .svedit-selectable) {
		display: none;
	}

	/*
	 * A full array (schema max_items) has no room, so it offers no
	 * insertion point. Decided per gap, because gaps inside a mark wrapper
	 * are not the array's direct children. A gap holding a node selection
	 * endpoint keeps its box, for the reason above.
	 */
	:global(.node-gap.full:not(.selection-endpoint) .svedit-selectable) {
		display: none;
	}

	:global(.node-gap:not(.positioned) .svedit-selectable) {
		position: absolute;
		pointer-events: none;
		width: 0;
		height: 0;
		overflow: clip;
	}

	/* ------------------------------------------------------------------ */
	/* The geometry a gap and its marker share                             */
	/* ------------------------------------------------------------------ */

	/*
	 * A gap's hit area and its marker (NodeGapMarkers) stand on the same
	 * seam, so they read the same anchors under the same names and derive
	 * the same quantities. The rules below declare them once for both: the
	 * gap on its wrapper (its selectable inherits them), the marker on
	 * itself. The kinds pair up:
	 *
	 *   mid       .node-gap.gap-after:not(.last)     .gap-marker.gap-mid
	 *   leading   .node-gap.gap-before:not(.empty)   .gap-marker.gap-edge.first
	 *   trailing  .node-gap.gap-after.last           .gap-marker.gap-edge.last
	 *
	 * The empty-array gap and marker share nothing: the gap fills the
	 * placeholder with inset: 0, the marker is anchored to it.
	 *
	 * Anchor references, passed inline as dashed idents:
	 *   --_ref    the node a position is measured from: the previous node,
	 *             an edge's own node, or the empty array's placeholder
	 *   --_next   the next node (mid gaps)
	 *   --_array  the node array
	 *
	 * Insets that are the same for both are declared here too; the row
	 * flow's main-axis insets and the minimum sizes, which differ, stay
	 * with each component. The one quantity that differs is --_reach, how far an edge
	 * reaches past its node: --_eg for a gap's hit area, --_gm for a marker.
	 * Zero specificity, so each component's own rules (and a consumer's)
	 * win.
	 *
	 * Fallback 9999999px: when --_ref is orphan (node briefly missing
	 * during edits), anchor() without a fallback invalidates the custom
	 * property and `top` falls back to 0, placing the box at the top of its
	 * containing block as a giant overlay. 9999999px ensures orphan anchors
	 * produce huge values that min() excludes instead.
	 * LIMIT: documents taller or wider than 9999999px will re-surface the
	 * reported giant-overlay bug — the fallback must exceed the containing
	 * block's dimensions to land off-screen. If you need to support larger
	 * documents, bump this value here and in the matching `* 9999999px`
	 * branch-disable trick throughout this file (and in
	 * NodeGapMarkers.svelte). Stay below ~33M px to avoid Blink's
	 * LayoutUnit ceiling.
	 *
	 * Cross-axis extent: across the flow axis (left/right in column flow,
	 * top/bottom in row flow) a gap and its marker span the reference
	 * node's edges (--_x-*), or those of the element named by
	 * --node-caret-extent, so a table's row of cells can have its column
	 * gaps run through the whole table. Node resets the token on every
	 * node, so it never reaches an array nested inside a node.
	 *
	 * Edge gaps extend outward and clamp to the containing block edge
	 * (0px floor). This can overlap neighboring elements when the node
	 * array isn't alone in its parent. anchor() only sees the border
	 * box, so it can't detect margin, gap, or parent padding around
	 * the container. --node-caret-boundary lets consumers set an
	 * explicit clamp target (a parent element's anchor-name) so edge
	 * gaps stop at that boundary instead. --node-caret-boundary-x and
	 * --node-caret-boundary-y override per-axis, falling back to
	 * --node-caret-boundary when unset.
	 *
	 * Row/column flow uses var(--row, 1) with the * 9999999 multiplier
	 * trick:
	 *   --_R = var(--row, 1)           → 1 in row, 0 in column
	 *   --_C = calc(1 - var(--row, 1)) → 1 in column, 0 in row
	 * Inside min(), + var(--_R) * 9999999px disables a column branch in
	 * row flow, + var(--_C) * 9999999px a row branch in column flow.
	 */
	:global(:where(.node-gap.positioned, .gap-marker)) {
		--_eg: var(--node-caret-edge-gap, 24px);
		--_gm: var(--node-caret-gap-min-size, 16px);
		--_R: var(--row, 1);
		--_C: calc(1 - var(--row, 1));
		--_s-t: anchor(var(--_ref) top, 9999999px);
		--_s-b: anchor(var(--_ref) bottom, 9999999px);
		--_s-l: anchor(var(--_ref) left, 9999999px);
		--_s-r: anchor(var(--_ref) right, 9999999px);
		--_x-t: anchor(var(--node-caret-extent, var(--_ref)) top, 9999999px);
		--_x-b: anchor(var(--node-caret-extent, var(--_ref)) bottom, 9999999px);
		--_x-l: anchor(var(--node-caret-extent, var(--_ref)) left, 9999999px);
		--_x-r: anchor(var(--node-caret-extent, var(--_ref)) right, 9999999px);
	}
	:global(:where(.node-gap.positioned.gap-after:not(.last), .gap-marker.gap-mid)) {
		--_n-t: anchor(var(--_next) top);
		--_n-l: anchor(var(--_next) left);
		--_c-r: anchor(var(--_array) right);
		--_mid: calc((var(--_s-b) + var(--_n-t)) / 2 - var(--_gm) / 2);
	}
	:global(:where(.node-gap.positioned.gap-before:not(.empty), .gap-marker.gap-edge.first)) {
		--_b-t: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) top,
			0px
		);
		--_b-l: anchor(
			var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) left,
			0px
		);
	}
	:global(:where(.node-gap.positioned.gap-after.last, .gap-marker.gap-edge.last)) {
		--_c-r: anchor(var(--_array) right);
		--_b-b: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) bottom,
			0px
		);
		--_b-r: anchor(
			var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) right,
			0px
		);
		--_b-bt: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) bottom,
			9999999px
		);
		--_b-rl: anchor(
			var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) right,
			9999999px
		);
	}

	/* Between two siblings: column centers vertically (at least --_gm
	   high), row spans the cross axis */
	:global(
		:where(.node-gap.positioned.gap-after:not(.last) .svedit-selectable, .gap-marker.gap-mid)
	) {
		top: min(
			calc(var(--_s-b) + var(--_R) * 9999999px),
			calc(var(--_mid) + var(--_R) * 9999999px),
			calc(var(--_x-t) + var(--_C) * 9999999px)
		);
		bottom: min(
			calc(var(--_n-t) + var(--_R) * 9999999px),
			calc(var(--_mid) + var(--_R) * 9999999px),
			calc(var(--_x-b) + var(--_C) * 9999999px)
		);
	}

	/* Before first node: col extends up, row extends left */
	:global(
		:where(
			.node-gap.positioned.gap-before:not(.empty) .svedit-selectable,
			.gap-marker.gap-edge.first
		)
	) {
		top: min(
			calc(max(var(--_b-t), calc(var(--_s-t) - var(--_reach))) + var(--_R) * 9999999px),
			calc(var(--_x-t) + var(--_C) * 9999999px)
		);
		bottom: min(
			calc(var(--_s-t) + var(--_R) * 9999999px),
			calc(var(--_x-b) + var(--_C) * 9999999px)
		);
		left: min(
			calc(var(--_x-l) + var(--_R) * 9999999px),
			calc(max(var(--_b-l), calc(var(--_s-l) - var(--_reach))) + var(--_C) * 9999999px)
		);
		right: min(
			calc(var(--_x-r) + var(--_R) * 9999999px),
			calc(var(--_s-l) + var(--_C) * 9999999px)
		);
	}

	/* After last node: col extends down, row spans the cross axis. top
	   also clamps to boundary_bottom - reach so that a minimum height
	   (which wins over bottom in overconstrained abs-pos) cannot push the
	   element past the boundary. */
	:global(
		:where(.node-gap.positioned.gap-after.last .svedit-selectable, .gap-marker.gap-edge.last)
	) {
		top: min(
			calc(min(var(--_s-b), calc(var(--_b-bt) - var(--_reach))) + var(--_R) * 9999999px),
			calc(var(--_x-t) + var(--_C) * 9999999px)
		);
		bottom: min(
			calc(max(var(--_b-b), calc(var(--_s-b) - var(--_reach))) + var(--_R) * 9999999px),
			calc(var(--_x-b) + var(--_C) * 9999999px)
		);
	}

	/* ------------------------------------------------------------------ */
	/* Positioned: the gap's own                                           */
	/* ------------------------------------------------------------------ */

	/*
	 * Anchor references resolved from CSS variable names passed via
	 * inline style (see the shared geometry above). Keeps JS minimal and
	 * anchor() in CSS.
	 */
	:global(.node-gap.positioned) {
		--_reach: var(--_eg);
	}
	:global(.node-gap.positioned.gap-after.last) {
		--_bl-l: anchor(var(--_bl, --_no-before-last) left, 9999999px);
	}

	:global(.node-gap.positioned .svedit-selectable) {
		user-select: none;
		pointer-events: auto;
		position: absolute;
		position-anchor: var(--_ref);
		/* anchors-visible for browsers that don't know the newer name yet */
		position-visibility: anchors-visible;
		position-visibility: anchor-visible;
		z-index: var(--node-caret-gap-z-index, 1);
		cursor: pointer;
	}

	:global(.node-gap.positioned .svedit-selectable[data-sent-to-back]) {
		z-index: 0;
	}

	/* Between two siblings: row centers horizontally. The last branch of
	   left is a safety clamp for wrap: it pins the gap inside the CB when
	   current/next wrap across rows. Disabled in nowrap/horizontal-scroll
	   where next is side-by-side on the same row (n-l > s-r) — there the
	   other branches position correctly and this clamp would wrongly force
	   the gap to CB right minus eg. */
	:global(.node-gap.positioned.gap-after:not(.last) .svedit-selectable) {
		left: min(
			calc(var(--_x-l) + var(--_R) * 9999999px),
			calc(var(--_s-r) + var(--_C) * 9999999px),
			calc(
				(var(--_s-r) + var(--_n-l)) / 2 - var(--_gm) / 2 + max(0px, var(--_s-r) - var(--_n-l)) *
					999 + var(--_C) * 9999999px
			),
			calc(
				100% - var(--_eg) + max(0px, var(--_n-l) - var(--_s-r) + 0.5px) * 9999 + var(--_C) *
					9999999px
			)
		);
		right: min(
			calc(var(--_x-r) + var(--_R) * 9999999px),
			calc(
				max(
						0px,
						min(
							var(--_n-l),
							calc((var(--_s-r) + var(--_n-l)) / 2 - var(--_gm) / 2),
							max(
								min(calc(var(--_c-r) - var(--_eg)), calc(var(--_s-r) - var(--_eg))),
								calc(var(--_s-r) - (var(--_n-l) - var(--_s-r)) * 999)
							)
						)
					) +
					var(--_C) * 9999999px
			)
		);
		min-height: calc(var(--_gm) * var(--_C));
		min-width: calc(var(--_gm) * var(--_R));
		/* min-height: max(calc(var(--_gm) * var(--_C)), calc(anchor-size(var(--_ref) height, 100%) * var(--_R)));
		min-width: max(calc(var(--_gm) * var(--_R)), calc(anchor-size(var(--_ref) width, 100%) * var(--_C))); */
	}

	/* After last node: row extends right.

	   left's third branch (100% - --_eg + max(0, --_s-r - 100% + 0.5px) * 9999)
	   is the wrap-layout safety clamp: in column or row+wrap layouts
	   where the last node sits WITHIN the CB (--_s-r < 100%), it pins
	   the gap inside the CB so it doesn't extend past the right edge.
	   The * 9999 multiplier disables this branch in nowrap horizontal-
	   scroll (where --_s-r > 100% — the trailing node has overflowed
	   the CB and the gap is expected to follow it).

	   right fills the whitespace up to --_eg past the container's right
	   edge, or --_eg past the last node's in overflow, where the gap
	   follows the node out past the container. When the node before the
	   last one starts right of the last node, the gap stops at its left
	   edge instead: in layouts where nodes overlap vertically across
	   columns (e.g. a staggered two-column grid), that node can sit in
	   the whitespace, and the gap would cover it (MUST RULE 2). The
	   * 9999 multiplier disables that clamp when the node starts left of
	   the last node's right edge, as it does in a single row. */
	:global(.node-gap.positioned.gap-after.last .svedit-selectable) {
		left: min(
			calc(var(--_x-l) + var(--_R) * 9999999px),
			calc(min(var(--_s-r), calc(var(--_b-rl) - var(--_eg))) + var(--_C) * 9999999px),
			calc(100% - var(--_eg) + max(0px, var(--_s-r) - 100% + 0.5px) * 9999 + var(--_C) * 9999999px)
		);
		right: min(
			calc(var(--_x-r) + var(--_R) * 9999999px),
			calc(
				max(
						var(--_b-r),
						min(calc(var(--_c-r) - var(--_eg)), calc(var(--_s-r) - var(--_eg))),
						calc(var(--_bl-l) - max(0px, var(--_bl-l) - var(--_s-r) + 0.5px) * 9999)
					) +
					var(--_C) * 9999999px
			)
		);
		min-height: calc(var(--_eg) * var(--_C));
		min-width: calc(var(--_eg) * var(--_R));
	}

	:global(.node-gap.positioned.gap-before:not(.empty) .svedit-selectable) {
		min-height: calc(var(--_eg) * var(--_C));
		min-width: calc(var(--_eg) * var(--_R));
	}

	/* Empty array: the gap fills its placeholder, which is this
	   selectable's containing block (NodeArrayProperty sets it
	   position: relative). inset:0 fills it with no anchor() — so no
	   .positioned gating and no anchor cost. The width:auto, height:auto
	   and pointer-events:auto override the :not(.positioned) 0×0
	   collapse; position-visibility:always overrides the .positioned
	   rule's anchor-visible, so a transient positioned toggle can't
	   hide the gap. */
	:global(.node-gap.gap-before.empty .svedit-selectable) {
		position: absolute;
		inset: 0;
		width: auto;
		height: auto;
		pointer-events: auto;
		position-visibility: always;
	}

	/* Debugging styles - DO NOT CHANGE OR REMOVE */
	/* :global(.node-gap.positioned .svedit-selectable) {
		outline: 2px solid rgba(238, 0, 255, 0.5);
		background-color: rgba(238, 0, 255, 0.5);
		outline-offset: -0.5px;
	} */
</style>
