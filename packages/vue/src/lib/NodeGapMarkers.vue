<script lang="ts">
import { computed, defineComponent, h, inject } from 'vue';
import type { PropType, VNode } from 'vue';
import NodeCaret from './NodeCaret.vue';
import { use_register } from './attach.js';
import type { RegistrationProps } from './attach.js';
import { array_id_of, node_keys_of, serialize_path } from '@svedit/core';
import type { DocumentPath, NodeArrayRenderContext, SveditRenderContext } from './types.js';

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
 * │ 3. Nodes that overlap each other leave no whitespace. The mid   │
 * │    marker then sits on the seam one sees, with its gap: the     │
 * │    next node's leading edge, or the previous node's trailing    │
 * │    edge while that node is lifted (NodeGap, lifts_previous).    │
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
 * Rendered with a render function so the markers are inserted as a flat
 * list. The component root is a fragment, so Vue adds two empty text
 * nodes as anchors next to the markers; the selection mapping looks its
 * elements up in the DomIndex and never meets them.
 */
type GapMarker = {
	key: string;
	offset: number;
	type: string;
	vars: string;
	is_first: boolean;
	is_last: boolean;
	has_pair: boolean;
	/** The nodes before and after a marker between two nodes, by key */
	previous?: string;
	next?: string;
};

export default defineComponent({
	name: 'NodeGapMarkers',
	props: {
		path: { type: Array as PropType<DocumentPath>, required: true },
		count: { type: Number, required: true }
	},
	setup(props) {
		const svedit = inject<SveditRenderContext>('svedit')!;
		const NodeGapTools = computed(() => svedit.session.config.system_components?.node_gap_tools);
		const node_gap_class = computed(() => svedit.session.config.node_gap_class);
		const path_str = computed(() => serialize_path(props.path));
		const visible = computed(() => svedit.visibility_registry.get_array_indices(path_str.value));

		// The node array this belongs to (rendered inside it). Its node
		// selection only changes when the selection enters, moves in or leaves
		// the array's owner, so caret moves elsewhere don't wake every marker list.
		const node_array = inject<NodeArrayRenderContext | undefined>('node_array_meta', undefined);
		// The names the markers are built from: the array's id and the keys of
		// its nodes
		const array_id = computed(() =>
			node_array ? node_array.array_id : array_id_of(svedit.session, props.path)
		);
		const placeholder_key = computed(() => `__ph-${array_id.value}`);
		const item_keys = () =>
			node_array ? node_array.keys : node_keys_of(svedit.session, props.path);
		// A marker is known by the node after its gap, never by its offset, so an
		// insert elsewhere in the array keeps the markers on screen as they are
		const slot_of = (keys: readonly string[], offset: number) =>
			`${array_id.value}-${keys[offset] ?? '__end'}`;

		const caret_gap_key = computed(() => {
			const s = node_array ? node_array.node_selection : svedit.session.selection_at(props.path);
			if (s?.type !== 'node' || s.anchor_offset !== s.focus_offset) return null;
			return slot_of(item_keys(), s.anchor_offset);
		});

		const my_gaps = computed(() => {
			const registry = svedit.visibility_registry;
			const count = props.count;
			const edge_state = registry.edge_map.get(path_str.value);
			const array_vars = `;--_array:--a-${array_id.value};--_flow:--flow-${array_id.value}`;
			const has_pair = count >= 2;

			const result: GapMarker[] = [];

			if (count === 0) {
				if (visible.value.has(0)) {
					result.push({
						key: slot_of([], 0),
						offset: 0,
						type: 'gap-empty',
						vars: `--_ct:--g-${placeholder_key.value}-before;--_ref:--n-${placeholder_key.value}${array_vars}`,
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
			const keys = item_keys();
			const anchor = (index: number) => `--n-${keys[index]}`;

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

				// The gap belongs to the first node before it, else to the previous node
				const g_anchor = is_first ? `--g-${keys[0]}-before` : `--g-${keys[offset - 1]}-after`;

				let type: string, vars: string;
				if (is_first || is_last) {
					type = 'gap-edge';
					vars = `--_ct:${g_anchor};--_ref:${anchor(is_first ? 0 : count - 1)}${array_vars}`;
				} else {
					type = 'gap-mid';
					vars = `--_ct:${g_anchor};--_ref:${anchor(offset - 1)};--_next:${anchor(
						offset
					)}${array_vars}`;
				}

				result.push({
					key: slot_of(keys, offset),
					offset,
					type,
					vars,
					is_first,
					is_last,
					has_pair,
					previous: type === 'gap-mid' ? keys[offset - 1] : undefined,
					next: type === 'gap-mid' ? keys[offset] : undefined
				});
			}
			return result;
		});

		// The seam after a lifted node is that node's trailing edge, see
		// the registry's `lifts_previous`, which the gap asks too. The
		// slots of the lifted markers, joined: the markers render again when
		// that set changes, not whenever the selection moves.
		const lifted = computed(() => {
			const registry = svedit.visibility_registry;
			let slots = '';
			for (const gap of my_gaps.value) {
				if (gap.previous === undefined || gap.next === undefined) continue;
				if (registry.lifts_previous(gap.previous, gap.next)) slots += `${gap.key} `;
			}
			return slots;
		});

		// A position inside a marker reads as its gap's (DomIndex). Each marker
		// on screen keeps one registration, with the offset of its latest render.
		const offsets = new Map<string, number>();
		const registrations = new Map<string, RegistrationProps>();
		const registration_of = (key: string): RegistrationProps => {
			let registration = registrations.get(key);
			if (!registration) {
				const hooks = use_register(
					() => key,
					(el) =>
						svedit.dom_index.register_marker(
							el,
							() => props.path,
							() => offsets.get(key) ?? -1
						)
				);
				registration = {
					...hooks,
					onVnodeBeforeUnmount() {
						hooks.onVnodeBeforeUnmount();
						registrations.delete(key);
						offsets.delete(key);
					}
				};
				registrations.set(key, registration);
			}
			return registration;
		};

		return () => {
			const lifted_slots = lifted.value ? new Set(lifted.value.split(' ')) : null;
			return my_gaps.value.map((gap) => {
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
				offsets.set(gap.key, gap.offset);
				return h(
					'div',
					{
						key: gap.key,
						...registration_of(gap.key),
						class: [
							'gap-marker',
							gap.type,
							node_gap_class.value?.(props.path, gap.offset, svedit.session),
							{
								active: is_active,
								first: gap.is_first,
								last: gap.is_last,
								pair: gap.has_pair
							}
						],
						style: `${gap.vars};anchor-name:--gm-${gap.key}${
							lifted_slots?.has(gap.key) ? ';--_pf:1' : ''
						}`,
						contenteditable: 'false'
					},
					children
				);
			});
		};
	}
});
</script>

<style scoped>
/*
	 * Public customization tokens (set on an ancestor or this component):
	 * --editing-stroke
	 * --node-caret-gap-color
	 * --node-caret-symbol-size
	 * --node-caret-symbol-gap
	 * --node-caret-symbol-bg
	 * --node-caret-symbol-mask
	 * --node-caret-marker-inset
	 * --node-caret-edge-gap
	 * --node-caret-gap-min-size
 * --node-caret-nested-edge-gap
 * --node-caret-canvas-color
	 * --node-caret-marker-padding
	 * --node-caret-marker-z-index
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
	 * --node-caret-extent            (anchor-name of an element whose edges
	 *                                  across the flow axis gaps and markers
	 *                                  span instead of the adjacent node's, e.g.
	 *                                  a table around a row of cells. Reset on
	 *                                  every node, so it applies to the array it
	 *                                  is set on and not to nested arrays.)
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
 * A marker shares its geometry with its gap: the anchor names, the
 * derived quantities (--_eg, --_gm, --_R, --_C, --_s-*, --_x-*, --_n-*,
 * --_b-*, the row flow's --_d and flow coordinates), the insets and the
 * cross-axis extent (--node-caret-extent) are declared once for both, in
 * NodeGap's styles. Here only what differs: --_reach, how far an edge
 * marker reaches past its node, the minimum size of edge markers, and
 * where a row marker sits at a wrap and after the last node, narrowed
 * to the array's reference gap: the whitespace between its first two
 * nodes, measured once by the array's flow box (--_rg).
 *
 * Anchor CSS custom properties (set via inline style on each element):
 *   --_ct     node gap (.svedit-selectable anchor-name, unused by markers)
 *   --_ref    adjacent node (edge gaps), previous node (mid gaps) or
 *             placeholder (empty arrays)
 *   --_next   next node (mid gaps, row same-line vs wrap detection)
 *   --_array  node-array container
 *   --_flow   the array's flow box (row flow sign and reference gap)
 *
 * position-anchor ties the marker's containing-block/scroll behavior to
 * a specific anchor element, so the marker tracks its anchor's scroll
 * container the same way NodeGap's .svedit-selectable does. Without it,
 * markers inside a nested scroll container stay fixed in viewport space
 * while the anchored nodes scroll away.
 */
.gap-marker {
	--_reach: var(--_gm);
	/* Row flow: the reference gap, a marker at least --_gm wide on it
	   (--_rw), and how far a marker narrower than --_gm reaches back
	   over the node before it, so it is centred on the reference gap
	   (--_hg): where the mark between that node and a next one on its
	   row would be. In a zero-gap grid too, where the marks between
	   nodes straddle their seams. */
	--_rg: anchor-size(var(--_flow) width, 0px);
	--_rw: max(var(--_rg), var(--_gm));
	--_hg: calc(min(0px, var(--_rg) - var(--_gm)) / 2);
	position: absolute;
	position-anchor: var(--_ref);
	position-visibility: anchor-visible;
	pointer-events: none;
	/* Deeper arrays paint their markers on top of the outer array's. */
	z-index: calc(var(--node-caret-marker-z-index, 2) + var(--svedit-depth));
	padding: var(--node-caret-marker-padding, 2px);
	margin: 0 !important; /* prevent unwanted margin from parent elements */
}

/* --------------------------------------------------------------------- */
/* Empty array                                                           */
/* --------------------------------------------------------------------- */

/* Column: the whole placeholder. Row: from where the flow starts
   (--_es), an edge gap along it, or the whole placeholder if that is
   less. --_ee is that box's inset, in `left` and `right` alike (see the
   flow coordinates in NodeGap). */
.gap-marker.gap-empty {
	--node-caret-row-inline-position: calc(var(--_R) * 0px + var(--_C) * 50%);
	--_es: min(var(--_d) * anchor(var(--_ref) left), var(--_d) * anchor(var(--_ref) right));
	--_ee: min(
		var(--_d) * var(--_es),
		var(--_d) * (var(--_es) + min(anchor-size(var(--_ref) width), var(--_eg)))
	);
	top: anchor(var(--_ref) top);
	bottom: anchor(var(--_ref) bottom);
	left: min(
		calc(anchor(var(--_ref) left) + var(--_R) * 9999999px),
		calc(var(--_ee) + var(--_C) * 9999999px)
	);
	right: max(
		calc(anchor(var(--_ref) right) + var(--_R) * -9999999px),
		calc(var(--_ee) + var(--_C) * -9999999px)
	);
}

/* Column: the same box without the row terms, which read the flow box
   (see the column rules in NodeGap) */
@container style(--row: 0) {
	.gap-marker.gap-empty {
		left: anchor(var(--_ref) left);
		right: anchor(var(--_ref) right);
	}
}

/* --------------------------------------------------------------------- */
/* Mid gap (between two nodes). Its box is shared with the gap (see      */
/* NodeGap): column flow spans from prev bottom to next top (at least   */
/* --_gm), row flow is centred on the whitespace when both nodes share  */
/* a row. Here only where a row marker sits at a wrap.                  */
/* --------------------------------------------------------------------- */

/* A wrap: the marker sits after prev at the end of its row, centred
   half a reference gap past prev's end and a reference gap wide (at
   least --_gm), so it reads as the gap the next node would have left;
   pulled back to end inside the boundary, which is the containing
   block unless a consumer names one. */
.gap-marker.gap-mid {
	--_near0: calc(var(--_pe) + var(--_hg));
	--_far: min(var(--_near0) + var(--_rw), var(--_b-end));
	--_near: min(var(--_near0), var(--_b-end) - var(--_gm));
}

/* --------------------------------------------------------------------- */
/* Edge gaps. Column flow, the cross axis and the leading edge are       */
/* shared with the gap (see NodeGap).                                    */
/* --------------------------------------------------------------------- */

/* An edge marker is at least --_gm along the flow and has no padding on
   that axis, so a marker with no room (flush against a boundary) has no
   size left to paint. */
.gap-marker.gap-edge {
	min-height: calc(var(--_gm) * var(--_C));
	min-width: calc(var(--_gm) * var(--_R));
	padding-block: calc(var(--node-caret-marker-padding, 2px) * var(--_R));
	padding-inline: calc(var(--node-caret-marker-padding, 2px) * var(--_C));
}

/* Edge last, row: a gap's width (--_gm) past the last node's end along
   the flow, never past the boundary (unless the node has overflowed
   the containing block, where the marker follows it), at least --_gm
   by reaching back over the node. */
.gap-edge.last {
	--_near0: var(--_ae);
	--_ww: var(--_gm);
	--_far: min(var(--_near0) + var(--_ww), var(--_b-end) + var(--_ovz) * 9999999px);
	--_near: min(var(--_near0), var(--_far) - var(--_gm));
}

/* With two or more nodes the trailing marker is narrowed to the
   reference gap and centred on the gap the last node would leave, like
   a wrap: on a wrapped line the two then stand in one column with the
   marks between the nodes above. In a zero-gap grid too, where it
   straddles the node's end, whether the node stops short of the
   array's end or reaches it. */
.gap-marker.gap-edge.last.pair {
	--_near0: calc(var(--_ae) + var(--_hg));
	--_ww: var(--_rw);
}

/* Column: the quantities declared above that only a row reads, for the
   reason given at the column rules in NodeGap. Each selector repeats the
   one that declares the names, so it wins by its place in the file. */
@container style(--row: 0) {
	.gap-marker {
		--_rg: initial;
		--_rw: initial;
		--_hg: initial;
	}
	.gap-marker.gap-empty {
		--_es: initial;
		--_ee: initial;
	}
	.gap-marker.gap-mid {
		--_near0: initial;
		--_far: initial;
		--_near: initial;
	}
	.gap-edge.last {
		--_near0: initial;
		--_ww: initial;
		--_far: initial;
		--_near: initial;
	}
	.gap-marker.gap-edge.last.pair {
		--_near0: initial;
		--_ww: initial;
	}
}

/* --------------------------------------------------------------------- */
/* Marker visuals (line + symbol). Hidden when active (caret shows).     */
/* --------------------------------------------------------------------- */

.gap-marker:not(.active)::before {
	content: '';
	position: absolute;
	--gap-center: calc(var(--node-caret-symbol-size) / 2 + var(--node-caret-symbol-gap, 4px));
}

/* Dashed line: horizontal (column) or vertical (row), a pseudo-element
   1px thick through the centre of the marker, inset by --_mi along the
   line. A marker with no size (a flush edge) then paints nothing.
   - The dashes are one 6px tile of a plain gradient, repeated along
     the line. Firefox paints no repeating-linear-gradient whose
     colour is not opaque, and the gap colour is not. */
.gap-marker:not(.active):not(.gap-empty)::before {
	--_mi: var(--node-caret-marker-inset, 2px);
	--_lc: max(0px, 50% - 0.5px);
	top: calc(var(--_mi) * var(--_R) + var(--_lc) * var(--_C));
	bottom: calc(var(--_mi) * var(--_R) + var(--_lc) * var(--_C));
	left: calc(var(--_mi) * var(--_C) + var(--_lc) * var(--_R));
	right: calc(var(--_mi) * var(--_C) + var(--_lc) * var(--_R));
	background-image: linear-gradient(
		calc(180deg - var(--_C) * 90deg),
		var(--node-caret-gap-color, var(--editing-stroke)) 0 3px,
		transparent 3px 6px
	);
	background-size: calc(var(--_C) * 6px + var(--_R) * 100%) calc(var(--_R) * 6px + var(--_C) * 100%);
	background-position: 0 0;
	background-repeat: repeat;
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

/* The insertion symbol: one mask image (--node-caret-symbol-mask, a
   plus by default, see svedit-nesting.css), scaled to the box. The
   size is explicit because an SVG with only a viewBox has none of
   its own. Centred by insets, not by translate(-50%, -50%): half of
   an odd box is half a pixel, which puts the 1px strokes across two
   pixels each. */
.gap-marker:not(.active)::after {
	content: '';
	position: absolute;
	width: var(--node-caret-symbol-size);
	height: var(--node-caret-symbol-size);
	top: calc(50% - var(--node-caret-symbol-size) / 2);
	left: calc(50% - var(--node-caret-symbol-size) / 2);
	/* Opaque by default: the gap colour mixed into the canvas colour, so
	   a dash of another line behind the symbol does not darken it. A
	   patch in the canvas colour behind the symbol would hide the dash
	   too, but shows as a dot on a tinted node. 57% gives the default
	   stroke, a quarter opaque, the colour it has on the canvas. */
	background: var(
		--node-caret-symbol-bg,
		oklch(
			from
				color-mix(
					in oklch,
					var(--node-caret-gap-color, var(--editing-stroke)) 57%,
					var(--node-caret-canvas-color, Canvas)
				)
				l c h / 1
		)
	);
	mask-image: var(--node-caret-symbol-mask);
	mask-size: 100% 100%;
	mask-repeat: no-repeat;
	mask-position: center;
}

/* Column flow: the symbol stands at the start of the line, and the
   dashes begin after it.
   - Why the start: lines of arrays nested in each other start at their
     own indentation, so the start is where a level's line and its hit
     area begin, and each level shows its own symbol there. The middle
     of the line would need one centre shared by all levels, which CSS
     cannot give without measuring (an anchor per marker, a size
     container or script); the end moves with any padding of a nested
     container.
   - Rows keep the symbol in the middle: their lines are short and
     seldom nest along the same axis.
   - The dashes are moved one pixel towards the start: an outer line
     that passes the symbol of a deeper level, a whole number of dash
     lengths (6px) in, then has a whole dash behind that symbol's bar,
     not half of one beside it. Content that indents by whole dash
     lengths gets even dashes where lines lie on each other.
   - A gradient has no logical direction, so a right-to-left line is
     cut from its other end. */
@container style(--row: 0) {
	.gap-marker:not(.active):not(.gap-empty) {
		&::before {
			background-position: -1px 0;
			mask-image: linear-gradient(
				to right,
				transparent calc(var(--node-caret-symbol-size) + 2px - var(--_mi)),
				black 0
			);
		}
		&:dir(rtl)::before {
			mask-image: linear-gradient(
				to left,
				transparent calc(var(--node-caret-symbol-size) + 2px - var(--_mi)),
				black 0
			);
		}
		&::after {
			left: auto;
			inset-inline-start: 0;
		}
	}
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
