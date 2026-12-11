<script setup lang="ts">
import { computed, inject } from 'vue';
import { serialize_path } from '@svedit/core';
import { should_position_gap } from './node_visibility.js';
import type { DocumentPath, NodeArrayRenderContext, SveditRenderContext } from './types.js';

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
 * Invisible keyboard caret selectable and gap hit area.
 *
 * Rendered as a sibling of Node elements inside NodeArrayProperty,
 * interleaved between nodes in DOM order. This ensures:
 * - Correct DOM order for native drag-to-select across nodes
 * - No containing-block issues from transform/filter/will-change on nodes
 *
 * Always present in the DOM when editable (stable structure for
 * selection anchoring, scrollTo, etc.). Anchor positioning is
 * activated lazily via the `.positioned` class, derived reactively
 * from the visibility registry's array_indices / edge_map. Vue's
 * reactive collections track reads at per-key granularity, so a
 * registry write only re-evaluates the adjacent gaps. Applying the
 * class declaratively (instead of imperative classList toggles) means
 * it survives DOM recreation without a document change (e.g. dev-mode HMR).
 *
 * `position-visibility: anchors-visible` does NOT skip anchor
 * resolution — the browser resolves all anchor() then hides the
 * result. The `.positioned` class toggle is required to prevent
 * O(N) anchor resolution on every layout pass.
 *
 * Row/column detection uses var(--row, 1) with the * 99999 multiplier
 * trick — no @container style() queries, works in all browsers.
 *
 * If you override this component via `system_components.node_gap`, make
 * sure your custom component also handles read-only mode by rendering a
 * plain `.node-gap` placeholder without editable internals, and honours
 * `full`: a full array (schema max_items) offers no insertion point,
 * except at a gap holding a node selection endpoint.
 */
const svedit = inject<SveditRenderContext>('svedit')!;
// The array's node selection, derived once per array and shared by its gaps
const node_array = inject<NodeArrayRenderContext | undefined>('node_array_meta', undefined);
const props = withDefaults(
	defineProps<{
		array_path: DocumentPath;
		offset: number;
		count: number;
		empty?: boolean;
		/** Whether the array holds its schema's max_items, so the gap offers no insertion point */
		full?: boolean;
	}>(),
	{ empty: false, full: false }
);
const is_editable = computed(() => svedit.editable);

const is_first = computed(() => props.offset === 0);
const is_last = computed(() => props.offset === props.count);
const type = computed(() => (is_first.value ? 'gap-before' : 'gap-after'));

const path_str = computed(() => serialize_path(props.array_path));
// get_array_indices lazily creates the (stable) reactive set for this
// array; membership reads below are tracked per key.
const near_indices = computed(() => svedit.visibility_registry.get_array_indices(path_str.value));
const positioned = computed(
	() =>
		is_editable.value &&
		should_position_gap(
			near_indices.value,
			svedit.visibility_registry.edge_map.get(path_str.value),
			props.offset,
			is_last.value,
			props.empty
		)
);

// A gap holding a node selection endpoint is never culled: the browser
// moves a selection endpoint out of a display:none element on the next
// drag or shift+click, which pulls the adjacent node into the selection.
const is_selection_endpoint = computed(() => {
	const selection = node_array?.node_selection;
	return (
		!!selection &&
		(selection.anchor_offset === props.offset || selection.focus_offset === props.offset)
	);
});

// Only gaps with a box need their anchor references and name. Leaving them
// out elsewhere spares off-screen gaps an anchor name, and a style change
// when indexes shift.
const has_box = computed(() => positioned.value || is_selection_endpoint.value || props.empty);

const gap_style = computed(() => {
	if (!is_editable.value || !has_box.value) return undefined;
	const prev_idx = props.offset - 1;
	const pa = is_first.value
		? `--${serialize_path([...props.array_path, 0])}`
		: `--${serialize_path([...props.array_path, prev_idx])}`;
	const next = `--${serialize_path([...props.array_path, props.offset])}`;
	const container = `--${serialize_path(props.array_path)}`;
	// The last gap also needs the node before the last one, which it must not cover
	const before_last =
		is_last.value && props.count >= 2
			? `;--_bl:--${serialize_path([...props.array_path, props.count - 2])}`
			: '';
	return `--_ref:${pa};--_next:${next};--_array:${container}${before_last}`;
});

const selectable_style = computed(() => {
	if (!is_editable.value || !has_box.value) return undefined;
	if (is_first.value)
		return `anchor-name:--g-${serialize_path([...props.array_path, 0])}-gap-before`;
	return `anchor-name:--g-${serialize_path([...props.array_path, props.offset - 1])}-gap-after`;
});

function cycle_z_index(e: MouseEvent) {
	const el = e.currentTarget as HTMLElement;
	if (el.hasAttribute('data-sent-to-back')) {
		document.querySelectorAll('.svedit-selectable[data-sent-to-back]').forEach((prev) => {
			prev.removeAttribute('data-sent-to-back');
		});
	}
	el.setAttribute('data-sent-to-back', '');
}
</script>

<template>
	<div
		v-if="is_editable"
		class="node-gap"
		:class="{
			'gap-before': is_first,
			'gap-after': !is_first,
			empty,
			last: is_last,
			positioned,
			full,
			'selection-endpoint': is_selection_endpoint
		}"
		:data-type="type"
		:data-gap-array-path="path_str"
		:data-gap-offset="offset"
		:style="gap_style"
	>
		<div class="svedit-selectable" :style="selectable_style" @pointerdown="cycle_z_index">
			<br />
		</div>
	</div>
	<div v-else class="node-gap"></div>
</template>

<style scoped>
.node-gap {
	display: contents;
	/* The native browser caret briefly appears inside .svedit-selectable for one frame
		before the model-driven NodeCaret renders at the correct edge position.
		Suppressing it here avoids a flash of the native caret. */
	caret-color: transparent;
}
</style>

<style>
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
.node-gap:not(.positioned):not(.empty):not(.selection-endpoint) .svedit-selectable {
	display: none;
}

/*
 * A full array (schema max_items) has no room, so it offers no
 * insertion point. Decided per gap, because gaps inside a mark wrapper
 * are not the array's direct children. A gap holding a node selection
 * endpoint keeps its box, for the reason above.
 */
.node-gap.full:not(.selection-endpoint) .svedit-selectable {
	display: none;
}

.node-gap:not(.positioned) .svedit-selectable {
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
 * NodeGapMarkers.vue). Stay below ~33M px to avoid Blink's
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
:where(.node-gap.positioned, .gap-marker) {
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
:where(.node-gap.positioned.gap-after:not(.last), .gap-marker.gap-mid) {
	--_n-t: anchor(var(--_next) top);
	--_n-l: anchor(var(--_next) left);
	--_c-r: anchor(var(--_array) right);
	--_mid: calc((var(--_s-b) + var(--_n-t)) / 2 - var(--_gm) / 2);
}
:where(.node-gap.positioned.gap-before:not(.empty), .gap-marker.gap-edge.first) {
	--_b-t: anchor(var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) top, 0px);
	--_b-l: anchor(
		var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) left,
		0px
	);
}
:where(.node-gap.positioned.gap-after.last, .gap-marker.gap-edge.last) {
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
:where(.node-gap.positioned.gap-after:not(.last) .svedit-selectable, .gap-marker.gap-mid) {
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
:where(.node-gap.positioned.gap-before:not(.empty) .svedit-selectable, .gap-marker.gap-edge.first) {
	top: min(
		calc(max(var(--_b-t), calc(var(--_s-t) - var(--_reach))) + var(--_R) * 9999999px),
		calc(var(--_x-t) + var(--_C) * 9999999px)
	);
	bottom: min(calc(var(--_s-t) + var(--_R) * 9999999px), calc(var(--_x-b) + var(--_C) * 9999999px));
	left: min(
		calc(var(--_x-l) + var(--_R) * 9999999px),
		calc(max(var(--_b-l), calc(var(--_s-l) - var(--_reach))) + var(--_C) * 9999999px)
	);
	right: min(calc(var(--_x-r) + var(--_R) * 9999999px), calc(var(--_s-l) + var(--_C) * 9999999px));
}

/* After last node: col extends down, row spans the cross axis. top
   also clamps to boundary_bottom - reach so that a minimum height
   (which wins over bottom in overconstrained abs-pos) cannot push the
   element past the boundary. */
:where(.node-gap.positioned.gap-after.last .svedit-selectable, .gap-marker.gap-edge.last) {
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
.node-gap.positioned {
	--_reach: var(--_eg);
}
.node-gap.positioned.gap-after.last {
	--_bl-l: anchor(var(--_bl, --_no-before-last) left, 9999999px);
}

.node-gap.positioned .svedit-selectable {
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

.node-gap.positioned .svedit-selectable[data-sent-to-back] {
	z-index: 0;
}

/* Between two siblings: row centers horizontally. The last branch of
   left is a safety clamp for wrap: it pins the gap inside the CB when
   current/next wrap across rows. Disabled in nowrap/horizontal-scroll
   where next is side-by-side on the same row (n-l > s-r) — there the
   other branches position correctly and this clamp would wrongly force
   the gap to CB right minus eg. */
.node-gap.positioned.gap-after:not(.last) .svedit-selectable {
	left: min(
		calc(var(--_x-l) + var(--_R) * 9999999px),
		calc(var(--_s-r) + var(--_C) * 9999999px),
		calc(
			(var(--_s-r) + var(--_n-l)) / 2 - var(--_gm) / 2 + max(0px, var(--_s-r) - var(--_n-l)) * 999 +
				var(--_C) * 9999999px
		),
		calc(
			100% - var(--_eg) + max(0px, var(--_n-l) - var(--_s-r) + 0.5px) * 9999 + var(--_C) * 9999999px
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
.node-gap.positioned.gap-after.last .svedit-selectable {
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

.node-gap.positioned.gap-before:not(.empty) .svedit-selectable {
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
.node-gap.gap-before.empty .svedit-selectable {
	position: absolute;
	inset: 0;
	width: auto;
	height: auto;
	pointer-events: auto;
	position-visibility: always;
}

/* Debugging styles - DO NOT CHANGE OR REMOVE */
/* .node-gap.positioned .svedit-selectable {
		outline: 2px solid rgba(238, 0, 255, 0.5);
		background-color: rgba(238, 0, 255, 0.5);
		outline-offset: -0.5px;
	} */
</style>
