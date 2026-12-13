<script lang="ts">
	import { getContext } from 'svelte';
	import NodeCaret from './NodeCaret.svelte';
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
	 * └─────────────────────────────────────────────────────────────────┘
	 *
	 * Insertion gap markers of a single node_array, rendered for the gaps
	 * near the viewport. Lives inside NodeArrayProperty to inherit --row.
	 *
	 * The active marker (carrying the caret) also renders the consumer's
	 * `system_components.node_gap_tools` component, which inherits --row and
	 * shows/hides with the caret. The marker has pointer-events: none, so
	 * interactive tools must set pointer-events: auto themselves.
	 *
	 * In a full array (`full`, schema max_items) the markers are hidden,
	 * except the active one, so the caret stays visible.
	 */
	let {
		path,
		count,
		full = false
	}: { path: DocumentPath; count: number; full?: boolean } = $props();

	const NO_GAPS: GapMarker[] = [];

	type GapMarker = {
		key: string;
		offset: number;
		type: string;
		vars: string;
		is_first: boolean;
		is_last: boolean;
		has_pair: boolean;
		/** An edge marker of an array that is not active, see "Which gaps show" in NodeGap */
		idle: boolean;
	};

	const svedit = getContext<SveditRenderContext>('svedit');
	// The node array this belongs to (rendered inside it)
	const node_array = getContext<NodeArrayRenderContext>('node_array_meta');
	let NodeGapTools = $derived(svedit.session.config.system_components?.node_gap_tools);
	let node_gap_class = $derived(svedit.session.config.node_gap_class);

	// A marker is known by the node after its gap, never by its offset, so an
	// insert elsewhere in the array keeps the markers on screen as they are
	const slot_of = (keys: readonly string[], offset: number) =>
		`${node_array.array_id}-${keys[offset] ?? '__end'}`;

	let caret_gap_key = $derived.by(() => {
		const selection = node_array.node_selection;
		if (!selection || selection.anchor_offset !== selection.focus_offset) return null;
		return slot_of(node_array.items.keys, selection.anchor_offset);
	});

	let gaps = $derived.by((): GapMarker[] => {
		// Read first, so arrays far from the viewport don't depend on their path,
		// which changes when their owner moves
		const near_indices = node_array.items.near_indices();
		if (near_indices.length === 0) return NO_GAPS;
		const keys = node_array.items.keys;
		const array_id = node_array.array_id;
		const anchor = (index: number) => `--n-${keys[index]}`;
		const array_vars = `;--_array:--a-${array_id};--_flow:--flow-${array_id}`;
		const active = node_array.active;
		const marker = (offset: number, type: string, vars: string): GapMarker => ({
			key: slot_of(keys, offset),
			offset,
			type,
			vars: `${vars}${array_vars}`,
			is_first: offset === 0,
			is_last: offset === count,
			has_pair: count >= 2,
			idle: type === 'gap-edge' && !active
		});
		// A marker follows its gap, which steps back beside a node that holds
		// the selection while the array is not active (NodeGap, "Which gaps show")
		const registry = svedit.visibility_registry;
		const shows = (index: number) => active || !registry.holds_selection(keys[index]);

		if (count === 0) {
			return near_indices[0] === 0
				? [
						marker(
							0,
							'gap-empty',
							`--_ct:--g-${node_array.placeholder_key}-before;--_ref:--n-${node_array.placeholder_key}`
						)
					]
				: NO_GAPS;
		}

		// Iterating the near indices (O(visible)) instead of 0..count
		const near = near_indices.filter((index) => index < count);
		if (near.length === 0) return NO_GAPS;

		const edge_state = node_array.items.edge;
		const edge = (offset: number, adjacent: number) => {
			return marker(
				offset,
				'gap-edge',
				`--_ct:--g-${keys[adjacent]}-${offset === 0 ? 'before' : 'after'};--_ref:${anchor(adjacent)}`
			);
		};

		const result: GapMarker[] = [];
		// Edge gaps also require the edge node to have reached the container edge
		if (near[0] === 0 && edge_state?.first === true && shows(0)) result.push(edge(0, 0));
		// Mid gaps between consecutive near nodes
		for (let index = 1; index < near.length; index++) {
			const offset = near[index];
			if (offset !== near[index - 1] + 1) continue;
			if (!shows(offset - 1) || !shows(offset)) continue;
			result.push(
				marker(
					offset,
					'gap-mid',
					`--_ct:--g-${keys[offset - 1]}-after;--_ref:${anchor(offset - 1)};--_next:${anchor(offset)}`
				)
			);
		}
		if (near.at(-1) === count - 1 && edge_state?.last === true && shows(count - 1)) {
			result.push(edge(count, count - 1));
		}
		return result;
	});
</script>

{#each gaps as gap (gap.key)}
	<div
		class={['gap-marker', gap.type, node_gap_class?.(path, gap.offset, svedit.session)]}
		class:active={gap.key === caret_gap_key}
		class:first={gap.is_first}
		class:last={gap.is_last}
		class:pair={gap.has_pair}
		class:idle={gap.idle}
		class:full
		style={`${gap.vars};anchor-name:--gm-${gap.key}`}
		{@attach (el: HTMLElement) => {
			const array_path = path;
			const offset = gap.offset;
			return svedit.dom_index.register_marker(
				el,
				() => array_path,
				() => offset
			);
		}}
		contenteditable="false"
	>
		<!-- A marker must never be empty: Chrome treats an empty non-editable element as a caret
		stop, so ArrowRight in the last gap would move the caret into the node array -->
		<span class="gap-marker-anchor"></span>
		{#if gap.key === caret_gap_key}
			<NodeCaret />
			{#if NodeGapTools}
				<NodeGapTools {path} offset={gap.offset} is_first={gap.is_first} is_last={gap.is_last} />
			{/if}
		{/if}
	</div>
{/each}

<style>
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
	 *                                  neighbors. See NodeGap.svelte for details.)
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
	:global(.svedit-canvas:active) .gap-marker {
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
		   (--_hg). Not in a zero-gap grid (under half a pixel), where the
		   marker starts at the node's end. */
		--_rg: anchor-size(var(--_flow) width, 0px);
		--_rw: max(var(--_rg), var(--_gm));
		--_hg: calc(min(0px, var(--_rg) - var(--_gm)) / 2 * max(0, sign(var(--_rg) - 0.5px)));
		position: absolute;
		position-anchor: var(--_ref);
		/* anchors-visible for browsers that don't know the newer name yet */
		position-visibility: anchors-visible;
		position-visibility: anchor-visible;
		pointer-events: none;
		/* Deeper arrays paint their markers on top of the outer array's. */
		z-index: calc(var(--node-caret-marker-z-index, 2) + var(--svedit-depth));
		padding: var(--node-caret-marker-padding, 2px);
		margin: 0 !important; /* prevent unwanted margin from parent elements */
	}

	/* A full array (schema max_items) offers no insertion point. The active
	   marker carries the caret, so it stays. */
	.gap-marker.full:not(.active) {
		display: none;
	}

	/* The marker of an idle array's edge gap, hidden with its gap where an
	   enclosing array flows the same way (NodeGap, "Which gaps show"). */
	@container style(--row: 0) and style(--_svedit-in-column: 1) {
		.gap-marker.idle:not(.active) {
			display: none;
		}
	}
	@container style(--row: 1) and style(--_svedit-in-row: 1) {
		.gap-marker.idle:not(.active) {
			display: none;
		}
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

	.gap-marker.gap-edge {
		min-height: var(--_gm);
		min-width: var(--_gm);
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
	   reference gap, like a wrap. While the last node stops short of the
	   array's end (alone on a wrapped line, say) it is centred on the
	   gap the node would leave, even in a zero-gap grid, where it
	   straddles the node's end; at the array's end it starts at the
	   node's end (--_short is 1 or 0). */
	.gap-marker.gap-edge.last.pair {
		--_c-end: max(
			var(--_d) * anchor(var(--_array) left, 0%),
			var(--_d) * anchor(var(--_array) right, 100%)
		);
		--_short: max(0, sign(var(--_c-end) - var(--_ae) - 0.5px));
		--_near0: calc(var(--_ae) + min(0px, var(--_rg) - var(--_gm)) / 2 * var(--_short));
		--_ww: var(--_rw);
	}

	/* --------------------------------------------------------------------- */
	/* Marker visuals (line + symbol). Hidden when active (caret shows).     */
	/* --------------------------------------------------------------------- */

	.gap-marker:not(.active) {
		&::before {
			content: '';
			position: absolute;
			--gap-center: calc(var(--node-caret-symbol-size) / 2 + var(--node-caret-symbol-gap, 4px));
		}

		/* Dashed line: horizontal (column) or vertical (row).
		   Column: top=50% bottom=50% → zero height, border-top is the line.
		   Row: left=50% right=50% → zero width, border-left is the line.
		   No explicit height/width — inset pairs control dimensions. */
		&:not(.gap-empty)::before {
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
		&.gap-empty::before {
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
		&::after {
			content: '';
			position: absolute;
			width: var(--node-caret-symbol-size);
			height: var(--node-caret-symbol-size);
			top: calc(50% - var(--node-caret-symbol-size) / 2);
			left: calc(50% - var(--node-caret-symbol-size) / 2);
			background: var(--node-caret-symbol-bg, var(--node-caret-gap-color, var(--editing-stroke)));
			mask-image: var(--node-caret-symbol-mask);
			mask-size: 100% 100%;
			mask-repeat: no-repeat;
			mask-position: center;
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
