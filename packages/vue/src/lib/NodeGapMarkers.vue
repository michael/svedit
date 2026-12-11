<script lang="ts">
import { computed, defineComponent, h, inject } from 'vue';
import type { PropType, VNode } from 'vue';
import NodeCaret from './NodeCaret.vue';
import { PATH_SEPARATOR, serialize_path } from '@svedit/core';
import type { DocumentPath, SveditRenderContext } from './types.js';

/**
 * ┌─────────────────────────────────────────────────────────────────┐
 * │ MUST RULES — do not violate when modifying this file            │
 * ├─────────────────────────────────────────────────────────────────┤
 * │ 1. Edge markers (gap-edge.first / gap-edge.last) MUST render    │
 * │    OUTSIDE the node-array container — they extend into the     │
 * │    whitespace above/below (column) or left/right (row) of the  │
 * │    first/last node. They only clamp inward when the consumer   │
 * │    explicitly opts in via --node-caret-boundary(-x/-y).        │
 * │ 2. Markers MUST NEVER cover nodes. Mid markers stay in the      │
 * │    whitespace between nodes, edge markers outside the node      │
 * │    array bounds. They follow the gaps, with the same intended   │
 * │    overlaps (markers have pointer-events: none, so these only   │
 * │    paint):                                                      │
 * │    - A mid marker whose whitespace is narrower than --_gm is    │
 * │      centred on it and may overlap each neighbour by up to      │
 * │      --_gm / 2.                                                 │
 * │    - An edge marker clamped by --node-caret-boundary closer     │
 * │      than --_gm to its node reaches into the node by up to      │
 * │      --_gm.                                                     │
 * │    - Edge markers of a nested array extend outward (rule 1), so │
 * │      they may lie over a touching node of the enclosing array.  │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * Renders insertion gap markers for a single node_array.
 *
 * Lives inside NodeArrayProperty so it inherits the --row CSS variable.
 * Uses var(--row, 1) with the * 9999999 multiplier trick to switch between
 * column and row positioning/visuals in pure CSS — no container queries.
 *
 * Reads visibility state directly from the registry. The reactive set's
 * per-key tracking on `.has()` and iteration means this component only
 * re-evaluates when THIS array's visible-index set changes.
 *
 * The active marker (the one carrying the caret) additionally renders the
 * consumer's `system_components.node_gap_tools` component when configured
 * — an extension point for gap-scoped tools (e.g. an insert button).
 * Rendering inside the marker means the tool inherits --row for
 * orientation-aware styling and shows/hides together with the caret.
 * The marker has pointer-events: none — interactive tools must set
 * pointer-events: auto themselves.
 *
 * In a full array (`full`, schema max_items) the markers are hidden,
 * except the active one, so the caret stays visible.
 *
 * Rendered with a render function so the markers are inserted as a flat
 * list. The component root is a fragment, so Vue adds two empty text
 * nodes as anchors next to the markers; the selection mapping walks
 * elements by their data attributes and skips them.
 */
type GapMarker = {
	key: string;
	offset: number;
	type: string;
	vars: string;
	is_first: boolean;
	is_last: boolean;
	has_pair: boolean;
};

export default defineComponent({
	name: 'NodeGapMarkers',
	props: {
		path: { type: Array as PropType<DocumentPath>, required: true },
		count: { type: Number, required: true },
		/** Whether the array holds its schema's max_items, so its markers offer no insertion point */
		full: { type: Boolean, default: false }
	},
	setup(props) {
		const svedit = inject<SveditRenderContext>('svedit')!;
		const NodeGapTools = computed(() => svedit.session.config.system_components?.node_gap_tools);
		const node_gap_class = computed(() => svedit.session.config.node_gap_class);
		const path_str = computed(() => serialize_path(props.path));
		const visible = computed(() => svedit.visibility_registry.get_array_indices(path_str.value));

		const caret_gap_key = computed(() => {
			const s = svedit.session.selection;
			if (s?.type !== 'node' || s.anchor_offset !== s.focus_offset) return null;
			return `${serialize_path(s.path)}-gap-${s.anchor_offset}`;
		});

		const my_gaps = computed(() => {
			const registry = svedit.visibility_registry;
			const count = props.count;
			const edge_state = registry.edge_map.get(path_str.value);
			const anchor_prefix = `--${path_str.value}`;
			const g_prefix = `--g-${path_str.value}`;
			const container_var = `;--_c:${anchor_prefix}`;
			const has_pair = count >= 2;
			const pair_vars = has_pair
				? `;--_f:${anchor_prefix}${PATH_SEPARATOR}0;--_s:${anchor_prefix}${PATH_SEPARATOR}1`
				: '';

			const result: GapMarker[] = [];

			if (count === 0) {
				if (visible.value.has(0)) {
					result.push({
						key: `${path_str.value}-gap-0`,
						offset: 0,
						type: 'gap-empty',
						vars: `--_ct:${g_prefix}${PATH_SEPARATOR}0-gap-before;--_a:${anchor_prefix}${PATH_SEPARATOR}0${container_var}`,
						is_first: true,
						is_last: true,
						has_pair: false
					});
				}
				return result;
			}

			// Iterate visible indices (O(K)) instead of 0..count (O(N)) — at
			// 1000 nodes with ~30 visible, this drops 1001 set/map reads per
			// re-derivation to ~30. Filter stale indices >= count that may
			// briefly remain after a node delete.
			const sorted: number[] = [];
			for (const i of visible.value) {
				if (i >= 0 && i < count) sorted.push(i);
			}
			sorted.sort((a, b) => a - b);
			if (sorted.length === 0) return result;

			const offsets: number[] = [];
			function add_offset(offset: number) {
				if (!offsets.includes(offset)) offsets.push(offset);
			}

			// Emissions accumulate in ascending offset order, so iterating
			// `offsets` later doesn't need a sort.
			// Edge gap-before: emit if node 0 is in the near set AND the
			// edge_map says the first node has reached the array's leading
			// edge. edge_map is the scroll-aware BCR check that replaces
			// the stale IO clip_map for edge nodes.
			if (sorted[0] === 0 && edge_state?.first === true) {
				add_offset(0);
			}
			// Mid gaps: between consecutive visible nodes. The gap at offset N
			// sits between node N-1 and node N — emit when both are visible.
			for (let i = 0; i < sorted.length - 1; i++) {
				if (sorted[i + 1] === sorted[i] + 1) add_offset(sorted[i + 1]);
			}
			// Edge gap-after.last: same gate as gap-before but on the trailing edge.
			if (sorted[sorted.length - 1] === count - 1 && edge_state?.last === true) {
				add_offset(count);
			}

			for (const offset of offsets) {
				const is_first = offset === 0;
				const is_last = offset === count;

				const g_anchor = is_first
					? `${g_prefix}${PATH_SEPARATOR}0-gap-before`
					: `${g_prefix}${PATH_SEPARATOR}${offset - 1}-gap-after`;

				let type: string, vars: string;
				if (is_first || is_last) {
					type = 'gap-edge';
					const adjacent = is_first
						? `${anchor_prefix}${PATH_SEPARATOR}0`
						: `${anchor_prefix}${PATH_SEPARATOR}${count - 1}`;
					vars = `--_ct:${g_anchor};--_a:${adjacent}${container_var}${pair_vars}`;
				} else {
					type = 'gap-mid';
					const p_anchor = `${anchor_prefix}${PATH_SEPARATOR}${offset - 1}`;
					const n_anchor = `${anchor_prefix}${PATH_SEPARATOR}${offset}`;
					vars = `--_ct:${g_anchor};--_p:${p_anchor};--_n:${n_anchor}${container_var}${pair_vars}`;
				}

				result.push({
					key: `${path_str.value}-gap-${offset}`,
					offset,
					type,
					vars,
					is_first,
					is_last,
					has_pair
				});
			}
			return result;
		});

		return () =>
			my_gaps.value.map((gap) => {
				const is_active = gap.key === caret_gap_key.value;
				// A marker must never be empty: Chrome treats an empty non-editable element as a
				// caret stop, so ArrowRight in the last gap would move the caret into the node array
				const children: VNode[] = [h('span', { class: 'gap-marker-anchor' })];
				if (is_active) {
					children.push(h(NodeCaret));
					if (NodeGapTools.value) {
						children.push(
							h(NodeGapTools.value, {
								path: props.path,
								offset: gap.offset,
								is_first: gap.is_first,
								is_last: gap.is_last
							})
						);
					}
				}
				return h(
					'div',
					{
						key: gap.key,
						class: [
							'gap-marker',
							gap.type,
							node_gap_class.value?.(props.path, gap.offset, svedit.session),
							{
								active: is_active,
								first: gap.is_first,
								last: gap.is_last,
								pair: gap.has_pair,
								full: props.full
							}
						],
						style: `${gap.vars};anchor-name:--gm-${gap.key}`,
						'data-gap-array-path': path_str.value,
						'data-gap-offset': gap.offset,
						contenteditable: 'false'
					},
					children
				);
			});
	}
});
</script>

<style scoped>
/*
	 * Public customization tokens (set on an ancestor or this component):
	 * --editing-stroke
	 * --node-caret-gap-color
	 * --node-caret-symbol-size
	 * --node-caret-symbol-stroke
	 * --node-caret-symbol-gap
	 * --node-caret-symbol-bg
	 * --node-caret-symbol-mask
	 * --node-caret-marker-inset
	 * --node-caret-edge-gap
	 * --node-caret-gap-min-size
	 * --node-caret-marker-padding
	 * --node-caret-marker-z-index
	 * --node-caret-line-border
	 * --node-caret-empty-border
	 * --node-caret-empty-border-radius
	 * --node-caret-bg
	 * --node-caret-shadow
	 * --node-caret-border
	 * --node-caret-thickness
	 * --node-caret-inset
	 * --node-caret-radius
	 * --node-caret-z-index
	 * --node-caret-blink-duration
	 * --node-caret-animation
	 * --node-caret-row-inline-position
	 * --node-caret-boundary          (anchor-name of a parent element; edge
	 *                                  gaps clamp to its edges instead of 0px.
	 *                                  Prevents overlap when the node array has
	 *                                  neighbors. See NodeGap.vue for details.)
	 * --node-caret-boundary-x        (per-axis override; clamps left/right only)
	 * --node-caret-boundary-y        (per-axis override; clamps top/bottom only)
	 *
	 * Row/column detection uses var(--row, 1) with the * 9999999 multiplier
	 * trick throughout. Shorthand:
	 *   --_R: var(--row, 1)              (1 when row, 0 when column)
	 *   --_C: calc(1 - var(--row, 1))    (1 when column, 0 when row)
	 *
	 * Inside min(): + var(--_X) * 9999999px makes a branch huge → min ignores it.
	 * Inside max(): + var(--_X) * -9999999px makes a branch tiny → max ignores it.
	 * Nested min/max inherit the outermost convention: if the root is min(),
	 * all branches (even inside inner max()) use + 9999999px to disable.
	 */

/* Suppress caret blink during active click on a node gap. */
.svedit-canvas:active .gap-marker {
	--node-caret-animation: none;
}

/*
	 * Base marker positioning.
	 *
	 * Each subclass (gap-empty, gap-mid, gap-edge) provides its own
	 * top/left/bottom/right anchored to NODE elements directly — never
	 * to the NodeGap .svedit-selectable. This avoids chained anchor
	 * positioning (marker → selectable → node) which fails in some
	 * layouts.
	 *
	 * Anchor CSS custom properties (set via inline style on each element):
	 *   --_ct  node gap (.svedit-selectable anchor-name, unused by markers)
	 *   --_a   adjacent node (edge gaps) or placeholder (empty arrays)
	 *   --_p   previous node (mid gaps)
	 *   --_n   next node (mid gaps, row same-line vs wrap detection)
	 *   --_f   reference item 0 (row gap narrowing)
	 *   --_s   reference item 1 (row gap narrowing)
	 *   --_c   node-array container (edge row.last cap)
	 */
.gap-marker {
	--_eg: var(--node-caret-edge-gap, 24px);
	--_gm: var(--node-caret-gap-min-size, 16px);
	--_R: var(--row, 1);
	--_C: calc(1 - var(--row, 1));
	position: absolute;
	/* anchors-visible for browsers that don't know the newer name yet */
	position-visibility: anchors-visible;
	position-visibility: anchor-visible;
	pointer-events: none;
	z-index: var(--node-caret-marker-z-index, 2);
	padding: var(--node-caret-marker-padding, 2px);
	margin: 0 !important; /* prevent unwanted margin from parent elements */
}

/*
	 * position-anchor ties the marker's containing-block/scroll behavior to
	 * a specific anchor element, so the marker tracks its anchor's scroll
	 * container the same way NodeGap's .svedit-selectable does. Without it,
	 * markers inside a nested scroll container stay fixed in viewport space
	 * while the anchored nodes scroll away.
	 */
.gap-marker.gap-empty,
.gap-marker.gap-edge {
	position-anchor: var(--_a);
}
.gap-marker.gap-mid {
	position-anchor: var(--_p);
}

/* A full array (schema max_items) offers no insertion point. The active
   marker carries the caret, so it stays. */
.gap-marker.full:not(.active) {
	display: none;
}

/* --------------------------------------------------------------------- */
/* Empty array                                                           */
/* --------------------------------------------------------------------- */

.gap-marker.gap-empty {
	--node-caret-row-inline-position: calc(var(--_R) * 0px + var(--_C) * 50%);
	top: anchor(var(--_a) top);
	left: anchor(var(--_a) left);
	bottom: anchor(var(--_a) bottom);
	right: max(
		calc(anchor(var(--_a) right) + var(--_R) * -9999999px),
		calc(anchor(var(--_a) right) + var(--_C) * -9999999px),
		calc(anchor(var(--_a) left) - var(--_eg) + var(--_C) * -9999999px)
	);
}

/* --------------------------------------------------------------------- */
/* Mid gap (between two nodes) — anchors directly to --_p and --_n.     */
/* Column: spans from prev bottom to next top, with a centering branch  */
/* that guarantees at least --_gm height when the gap is too small.     */
/* Row: spans prev node. Row left/right use complex narrowing logic;    */
/* row branches all get + var(--_C) * 9999999px so they're ignored in     */
/* column layout.                                                        */
/* --------------------------------------------------------------------- */

.gap-marker.gap-mid {
	top: min(
		calc(anchor(var(--_p) bottom) + var(--_R) * 9999999px),
		calc(
			(anchor(var(--_p) bottom) + anchor(var(--_n) top)) / 2 - var(--_gm) / 2 + var(--_R) *
				9999999px
		),
		calc(anchor(var(--_p) top) + var(--_C) * 9999999px)
	);
	bottom: min(
		calc(anchor(var(--_n) top) + var(--_R) * 9999999px),
		calc(
			(anchor(var(--_p) bottom) + anchor(var(--_n) top)) / 2 - var(--_gm) / 2 + var(--_R) *
				9999999px
		),
		calc(anchor(var(--_p) bottom) + var(--_C) * 9999999px)
	);
	/* The fourth branch of left is wrap narrowing: it centers the marker in
	   a gap-width region at prev_right. The + 0.5px disables this branch for
	   zero-gap grids (items touching) where gap/2 - max(gap,--_gm)/2 would
	   incorrectly shift left by 8px. */
	/* The fifth branch of left is a safety clamp for wrap: it pins the
	   marker inside the CB when prev/next wrap across rows (so the marker
	   ends at the right edge of row 1). Disabled in nowrap/horizontal-scroll
	   where p and n are side-by-side on the same row — there the other
	   branches position correctly and this clamp would wrongly force the
	   marker to the CB right. */
	left: min(
		calc(anchor(var(--_p) left) + var(--_R) * 9999999px),
		calc(anchor(var(--_p) right) + var(--_C) * 9999999px),
		calc(
			(anchor(var(--_p) right) + anchor(var(--_n) left)) / 2 - var(--_gm) / 2 +
				max(0px, anchor(var(--_p) right) - anchor(var(--_n) left)) * 9999 + var(--_C) * 9999999px
		),
		calc(
			anchor(var(--_p) right) + (max(0px, anchor(var(--_s) left) - anchor(var(--_f) right))) / 2 -
				max(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right)), var(--_gm)) / 2 +
				max(0px, anchor(var(--_n) left) - anchor(var(--_p) right)) * 9999 +
				max(0px, anchor(var(--_f) right) - anchor(var(--_s) left) + 0.5px) * 9999 + var(--_C) *
				9999999px
		),
		calc(
			100% - var(--_gm) + max(0px, anchor(var(--_n) left) - anchor(var(--_p) right) + 0.5px) *
				9999 + var(--_C) * 9999999px
		),
		calc(
			100% - max(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right)), var(--_gm)) +
				max(
					0px,
					(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right))) -
						(anchor(var(--_c) right) - anchor(var(--_p) right)) - 0.5px
				) *
				9999 + max(0px, anchor(var(--_n) left) - anchor(var(--_p) right)) * 9999 + var(--_C) *
				9999999px
		)
	);
	/* The first branch of right is a CB-right floor, disabled in
	   nowrap/horizontal-scroll where n extends past CB right
	   (p_right - n_left > 0 in right context, equivalent to
	   n_left_body > p_right_body in layout). In that case the marker must
	   extend past CB right to reach the gap, so right must be allowed to
	   go negative. */
	/* In right, the first branch of the max() inside the min() is a
	   symmetric right-side narrowing. The + 0.5px mirrors the left fix: it
	   disables the branch for zero-gap grids to prevent an 8px inward shift. */
	right: max(
		calc(
			0px + var(--_C) * -9999999px -
				max(0px, anchor(var(--_p) right) - anchor(var(--_n) left) + 0.5px) * 9999
		),
		min(
			calc(anchor(var(--_p) right) + var(--_R) * 9999999px),
			calc(anchor(var(--_n) left) + var(--_C) * 9999999px),
			calc(
				(anchor(var(--_p) right) + anchor(var(--_n) left)) / 2 - var(--_gm) / 2 + var(--_C) *
					9999999px
			),
			max(
				calc(
					anchor(var(--_p) right) -
						(
							max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)) +
								max(max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)), var(--_gm))
						) /
						2 - max(0px, anchor(var(--_s) left) - anchor(var(--_f) right) + 0.5px) * 9999 +
						var(--_C) * 9999999px
				),
				calc(
					anchor(var(--_p) right) - var(--_gm) -
						max(
							0px,
							(anchor(var(--_p) right) - anchor(var(--_c) right)) -
								(max(0px, anchor(var(--_f) right) - anchor(var(--_s) left))) + 0.5px
						) *
						9999 + var(--_C) * 9999999px
				),
				calc(
					anchor(var(--_p) right) - var(--_gm) -
						max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)) * 9999 + var(--_C) *
						9999999px
				),
				calc(
					anchor(var(--_p) right) - (anchor(var(--_n) left) - anchor(var(--_p) right)) * 9999 +
						var(--_C) * 9999999px
				),
				min(
					calc(anchor(var(--_c) right) + var(--_C) * 9999999px),
					calc(anchor(var(--_p) right) - var(--_eg) + var(--_C) * 9999999px)
				)
			)
		)
	);
}

/* --------------------------------------------------------------------- */
/* Edge gaps                                                             */
/* --------------------------------------------------------------------- */

.gap-marker.gap-edge {
	min-height: var(--_gm);
	min-width: var(--_gm);
}

/* Edge first: column = above first node, row = left of first node */
.gap-edge.first {
	--_b-t: anchor(var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) top, 0px);
	--_b-l: anchor(
		var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) left,
		0px
	);
	top: min(
		calc(anchor(var(--_a) top) + var(--_C) * 9999999px),
		calc(max(var(--_b-t), calc(anchor(var(--_a) top) - var(--_gm))) + var(--_R) * 9999999px)
	);
	bottom: min(
		calc(anchor(var(--_a) bottom) + var(--_C) * 9999999px),
		calc(anchor(var(--_a) top) + var(--_R) * 9999999px)
	);
	left: min(
		calc(anchor(var(--_a) left) + var(--_R) * 9999999px),
		calc(max(var(--_b-l), calc(anchor(var(--_a) left) - var(--_gm))) + var(--_C) * 9999999px)
	);
	right: min(
		calc(anchor(var(--_a) right) + var(--_R) * 9999999px),
		calc(anchor(var(--_a) left) + var(--_C) * 9999999px)
	);
}

/* Edge last: column = below last node, row = right of last node.
	   top/left also clamp to boundary - gm so that min-height/min-width
	   (which win over bottom/right in overconstrained abs-pos) cannot
	   push the element past the boundary. */
.gap-edge.last {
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
	top: min(
		calc(anchor(var(--_a) top) + var(--_C) * 9999999px),
		calc(min(anchor(var(--_a) bottom), calc(var(--_b-bt) - var(--_gm))) + var(--_R) * 9999999px)
	);
	bottom: min(
		calc(anchor(var(--_a) bottom) + var(--_C) * 9999999px),
		calc(max(var(--_b-b), calc(anchor(var(--_a) bottom) - var(--_gm))) + var(--_R) * 9999999px)
	);
	left: min(
		calc(anchor(var(--_a) left) + var(--_R) * 9999999px),
		calc(min(anchor(var(--_a) right), calc(var(--_b-rl) - var(--_gm))) + var(--_C) * 9999999px),
		calc(100% - var(--_gm) + var(--_C) * 9999999px)
	);
	/* The last branch of right is the column / wrap-layout fill: when the
	   last item sits within the container (non-overflow), max picks
	   anchor(--_c right) and the marker stretches to the containers trailing
	   edge. In row-overflow this branch is dominated by anchor(--_a right),
	   which is smaller, so the marker follows the trailing node past the
	   container. */
	right: max(
		calc(var(--_b-r) + var(--_C) * -9999999px),
		calc(anchor(var(--_a) right) + var(--_R) * -9999999px),
		calc(anchor(var(--_a) right) - var(--_gm) + var(--_C) * -9999999px),
		calc(anchor(var(--_c) right) + var(--_C) * -9999999px)
	);
}

/* --------------------------------------------------------------------- */
/* Trailing gap in row with 2+ items: complex narrowing using --_f/--_s  */
/* Overrides .gap-edge.last — must re-include col branch for both left   */
/* (min: + 9999999px to disable) and right (max: * -9999999px to disable).   */
/* --------------------------------------------------------------------- */

/* Purpose of this + 0.5px: disable for zero-gap grids (see .gap-mid comment). */
.gap-marker.gap-edge.last.pair {
	/* The fifth branch of left is a safety clamp for wrap: it pins the
	   marker inside the CB when items 0 and 1 wrap across rows. Disabled in
	   nowrap/horizontal-scroll where items 0 and 1 are side-by-side on the
	   same row — there the anchor-based branches position correctly and
	   this clamp would wrongly force the marker to the CB right. */
	left: min(
		calc(anchor(var(--_a) left) + var(--_R) * 9999999px),
		calc(anchor(var(--_a) right) + var(--_C) * 9999999px),
		calc(var(--_b-rl) - var(--_gm) + var(--_C) * 9999999px),
		calc(
			anchor(var(--_a) right) + (max(0px, anchor(var(--_s) left) - anchor(var(--_f) right))) / 2 -
				max(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right)), var(--_gm)) / 2 +
				max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)) * 9999 +
				max(0px, anchor(var(--_a) right) - anchor(var(--_c) right) + 0.5px) * 9999 + var(--_C) *
				9999999px
		),
		calc(
			100% - var(--_gm) + max(0px, anchor(var(--_s) left) - anchor(var(--_f) right) + 0.5px) *
				9999 + var(--_C) * 9999999px
		),
		calc(
			100% - max(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right)), var(--_gm)) +
				max(
					0px,
					(max(0px, anchor(var(--_s) left) - anchor(var(--_f) right))) -
						(anchor(var(--_c) right) - anchor(var(--_a) right)) - 0.5px
				) *
				9999 + var(--_C) * 9999999px
		)
	);
	right: max(
		calc(anchor(var(--_a) right) + var(--_R) * -9999999px),
		calc(var(--_b-r) + var(--_C) * -9999999px),
		calc(
			anchor(var(--_a) right) -
				(
					max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)) +
						max(max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)), var(--_gm))
				) /
				2 - max(0px, anchor(var(--_s) left) - anchor(var(--_f) right)) * 9999 -
				max(0px, anchor(var(--_c) right) - anchor(var(--_a) right) + 0.5px) * 9999 + var(--_C) *
				-9999999px
		),
		calc(
			anchor(var(--_a) right) - var(--_gm) -
				max(
					0px,
					(anchor(var(--_a) right) - anchor(var(--_c) right)) -
						(max(0px, anchor(var(--_f) right) - anchor(var(--_s) left))) + 0.5px
				) *
				9999 + var(--_C) * -9999999px
		),
		calc(
			anchor(var(--_a) right) - var(--_gm) -
				max(0px, anchor(var(--_f) right) - anchor(var(--_s) left)) * 9999 + var(--_C) * -9999999px
		),
		min(
			calc(anchor(var(--_c) right) + var(--_C) * -9999999px),
			calc(anchor(var(--_a) right) - var(--_eg) + var(--_C) * -9999999px)
		)
	);
}

/* --------------------------------------------------------------------- */
/* Marker visuals (line + symbol). Hidden when active (caret shows).     */
/* --------------------------------------------------------------------- */

.gap-marker:not(.active)::before {
	content: '';
	position: absolute;
	--gap-center: calc(var(--node-caret-symbol-size, 6px) / 2 + var(--node-caret-symbol-gap, 4px));
}

/* Dashed line: horizontal (column) or vertical (row).
	   Column: top=50% bottom=50% → zero height, border-top is the line.
	   Row: left=50% right=50% → zero width, border-left is the line.
	   No explicit height/width — inset pairs control dimensions. */
.gap-marker:not(.active):not(.gap-empty)::before {
	--_mi: var(--node-caret-marker-inset, 2px);
	top: min(calc(50% + var(--_R) * 9999999px), calc(var(--_mi) + var(--_C) * 9999999px));
	bottom: min(calc(50% + var(--_R) * 9999999px), calc(var(--_mi) + var(--_C) * 9999999px));
	left: min(calc(var(--_mi) + var(--_R) * 9999999px), calc(50% + var(--_C) * 9999999px));
	right: min(calc(var(--_mi) + var(--_R) * 9999999px), calc(50% + var(--_C) * 9999999px));
	border-top: calc(var(--_C) * 1px) dashed var(--node-caret-gap-color, var(--editing-stroke));
	border-left: calc(var(--_R) * 1px) dashed var(--node-caret-gap-color, var(--editing-stroke));
	transform: translateY(calc(var(--_C) * -0.5px)) translateX(calc(var(--_R) * -0.5px));
	mask-image: radial-gradient(
		circle at center,
		transparent calc(var(--gap-center) - 0.5px),
		black var(--gap-center)
	);
}

/* Empty array marker (dashed outline for discoverability). */
.gap-marker:not(.active).gap-empty::before {
	inset: 0px;
	border: var(
		--node-caret-empty-border,
		1px dashed var(--node-caret-gap-color, var(--editing-stroke))
	);
	border-radius: var(--node-caret-empty-border-radius, 3px);
}

/* Centered insertion symbol (default mask renders a plus). */
.gap-marker:not(.active)::after {
	content: '';
	position: absolute;
	width: var(--node-caret-symbol-size, 6px);
	height: var(--node-caret-symbol-size, 6px);
	top: 50%;
	left: 50%;
	transform: translate(-50%, -50%);
	background: var(--node-caret-symbol-bg, var(--node-caret-gap-color, var(--editing-stroke)));
	mask: var(
		--node-caret-symbol-mask,
		linear-gradient(black, black) center / 100% var(--node-caret-symbol-stroke, 1px) no-repeat,
		linear-gradient(black, black) center / var(--node-caret-symbol-stroke, 1px) 100% no-repeat
	);
}

/* Debugging styles - DO NOT CHANGE OR REMOVE */
/* :global([data-type="node_array"]) {
		outline: 0.1px solid green;
	}
	.gap-marker {
		outline: 1px solid blue;
		outline-offset: 0.5px;
	} */
</style>
