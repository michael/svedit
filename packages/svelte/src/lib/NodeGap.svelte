<script module lang="ts">
	// Where gaps of nested arrays share a spot, the deepest is on top and
	// takes the press. Pressing again on the same spot sends it to the back,
	// so the press reaches the next one. That lasts only while the pointer
	// stays: a press somewhere else, or after the pointer has moved away,
	// starts at the deepest gap again.
	let pressed_at: { x: number; y: number } | null = null;
	function forget_presses(event: PointerEvent) {
		if (!pressed_at) return;
		if (Math.hypot(event.clientX - pressed_at.x, event.clientY - pressed_at.y) < 4) return;
		pressed_at = null;
		document.removeEventListener('pointermove', forget_presses);
		for (const previous of document.querySelectorAll('.svedit-selectable[data-sent-to-back]')) {
			previous.removeAttribute('data-sent-to-back');
		}
	}
	function cycle_z_index(event: PointerEvent) {
		// A touch sends no move before its press
		forget_presses(event);
		const el = event.currentTarget as HTMLElement;
		if (el.hasAttribute('data-sent-to-back')) {
			for (const previous of document.querySelectorAll('.svedit-selectable[data-sent-to-back]')) {
				previous.removeAttribute('data-sent-to-back');
			}
		}
		el.setAttribute('data-sent-to-back', '');
		// Once every gap under the press has had its turn, the next press
		// starts at the deepest again
		const under = document
			.elementsFromPoint(event.clientX, event.clientY)
			.filter((other) => other.matches('.svedit-selectable'));
		if (under.every((other) => other.hasAttribute('data-sent-to-back'))) {
			for (const other of under) other.removeAttribute('data-sent-to-back');
		}
		pressed_at = { x: event.clientX, y: event.clientY };
		document.addEventListener('pointermove', forget_presses);
	}
	// A second or third press in quick succession is a double or triple click
	// to the browser, which then selects a word or a block around the gap: a
	// range across the neighbouring nodes. On a gap such a press steps to the
	// next level like any other, so the gap places the caret itself.
	function keep_caret(event: MouseEvent) {
		if (event.detail < 2) return;
		event.preventDefault();
		window.getSelection()?.collapse(event.currentTarget as HTMLElement, 0);
	}
</script>

<script lang="ts">
	import { getContext } from 'svelte';
	import { should_position_gap } from '@svedit/core';
	import { EMPTY_KEY, ENDPOINT } from './node_visibility.svelte.js';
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
	 * │ 3. Nodes that overlap each other leave no whitespace. The gap   │
	 * │    then sits on the seam one sees: the next node's leading      │
	 * │    edge, or the previous node's trailing edge while that node   │
	 * │    is lifted (lifts_previous).                                  │
	 * └─────────────────────────────────────────────────────────────────┘
	 *
	 * Invisible keyboard caret selectable and gap hit area, rendered as a
	 * sibling of the nodes inside NodeArrayProperty, so DOM order supports
	 * native drag-to-select across nodes.
	 *
	 * Always present while editable. Anchor positioning is only activated
	 * through `.positioned` for gaps near the viewport (see
	 * node_visibility), since every positioned gap costs anchor resolution
	 * on each layout pass. Row/column flow is detected with var(--row, 1);
	 * a column (a literal `--row: 0`) also gets cheaper insets through a
	 * @container style() query, where the browser supports one.
	 *
	 * If you override this component via `system_components.node_gap`, also
	 * handle read-only mode by rendering a plain `.node-gap` placeholder.
	 */
	const svedit = getContext<SveditRenderContext>('svedit');
	// The array's path, items and node selection, shared by its gaps
	const node_array = getContext<NodeArrayRenderContext>('node_array_meta');
	// The item this gap comes before, absent for the trailing and empty-array gaps
	const item = getContext<NodeItemContext | undefined>('node_item');
	let {
		offset,
		count,
		empty = false
	}: { array_path: DocumentPath; offset: number; count: number; empty?: boolean } = $props();

	let is_last = $derived(!item && offset === count);
	// Mid gaps need both adjacent nodes near; edge gaps need their edge node
	// near and at the container edge (scroll-aware, see NodeArrayState.edge).
	// Read by key, so index shifts don't re-evaluate it.
	let near = $derived.by(() => {
		if (!svedit.editable) return false;
		const items = node_array.items;
		// An empty array's gap has no node before it, and reads no keys
		const previous = empty ? undefined : item ? items.prev.get(item.key) : items.keys.at(-1);
		if (item && previous === undefined) return false;
		const next = empty ? EMPTY_KEY : item?.key;
		return should_position_gap(
			empty ? 'empty' : !item ? 'last' : previous === null ? 'first' : 'mid',
			(side) => items.near.has((side === 'before' ? previous : next)!),
			() => items.edge
		);
	});
	// Which gaps show.
	//
	// Every gap of every array shows wherever the selection is, so the
	// insertion points do not come and go with the caret: a gap near the
	// viewport is positioned, whatever its array and whatever holds the
	// selection. Where gaps of nested arrays share a seam they are told
	// apart by where their lines start: the edge gap of an array nested in
	// one that flows the same way keeps to a narrow band at its own node,
	// and a press takes the deepest gap under it. Which way the arrays flow
	// is CSS and changes with the layout, so style queries below decide it
	// (see "Where arrays nest" in docs/insertion-geometry.md).
	let positioned = $derived(near);
	// A gap holding a node selection endpoint is never culled: the browser
	// moves a selection endpoint out of a display:none element on the next
	// drag or shift+click, which pulls the adjacent node into the selection.
	// Read as a flag of the item after the gap, so a selection that moves
	// re-evaluates the gaps it leaves and enters, and no others.
	let is_selection_endpoint = $derived(
		((node_array.items.ends.get(empty ? EMPTY_KEY : (item?.key ?? EMPTY_KEY)) ?? 0) & ENDPOINT) !==
			0
	);
	// Only gaps with a box need their anchor references. Leaving them out
	// elsewhere spares off-screen gaps a style change when indexes shift.
	let has_box = $derived(positioned || is_selection_endpoint || empty);
	// Whether the seam between two overlapping nodes is the trailing edge of
	// the node before the gap (the registry's `lifts_previous`, which the
	// marker asks too). A gap between two nodes only, and read only while
	// positioned, so a gap off screen reads no selection state.
	let lifts_previous = $derived.by(() => {
		if (!positioned || !item) return false;
		const previous = node_array.items.prev.get(item.key);
		if (!previous) return false;
		return svedit.visibility_registry.lifts_previous(previous, item.key);
	});
	// The gap's anchors, by the names of the nodes beside it, never by their
	// indexes: an insert elsewhere in the array rewrites no gap. Read only
	// while the gap has a box.
	let anchors = $derived.by(() => {
		if (!has_box) return null;
		const items = node_array.items;
		const array_id = node_array.array_id;
		// The node after the gap (none after the last node: a name no element
		// carries, so anchor() takes its fallback) and the node before it
		const next = empty ? node_array.placeholder_key : item?.key;
		const previous = item
			? (items.prev.get(item.key) ?? undefined)
			: empty
				? undefined
				: items.keys.at(-1);
		// The node the gap belongs to: the first node for the gap before it,
		// else the previous node; the placeholder in an empty array
		const owner = empty ? node_array.placeholder_key : (previous ?? next);
		// The last gap also needs the node before the last one, which it must not cover
		const before_last = is_last && count >= 2 ? `;--_bl:--n-${items.keys.at(-2)}` : '';
		return {
			vars: `--_ref:--n-${owner};--_next:--n-${next ?? '__no-anchor'};--_array:--a-${array_id};--_flow:--flow-${array_id}${before_last}`,
			name: `--g-${owner}-${offset === 0 ? 'before' : 'after'}`
		};
	});
</script>

{#if svedit.editable}
	<div
		class="node-gap"
		class:gap-before={offset === 0}
		class:gap-after={offset !== 0}
		class:empty
		class:last={is_last}
		class:positioned
		class:selection-endpoint={is_selection_endpoint}
		data-type={offset === 0 ? 'gap-before' : 'gap-after'}
		style={anchors && lifts_previous ? `${anchors.vars};--_pf:1` : anchors?.vars}
		{@attach (el: HTMLElement) =>
			svedit.dom_index.register_gap(
				el,
				node_array.array_id,
				item?.key ?? '',
				() => node_array.path,
				() => offset
			)}
	>
		<!-- svelte-ignore a11y_no_static_element_interactions -->
		<div
			class="svedit-selectable"
			style={anchors ? `anchor-name:${anchors.name}` : undefined}
			onpointerdown={cycle_z_index}
			onmousedown={keep_caret}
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

	/* A text selection across nodes includes the gaps between them, and the
	   browser paints each gap's line break as a block of selection colour. */
	:global(.node-gap .svedit-selectable::selection),
	:global(.node-gap .svedit-selectable ::selection) {
		background-color: transparent;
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
	 *   --_flow   the array's flow box (.svedit-array-flow in
	 *             NodeArrayProperty): the row flow's sign and reference gap
	 *
	 * The insets are declared here too. What differs stays with each
	 * component: the minimum sizes, where a wrap or a trailing edge ends
	 * (--_near and --_far), and --_reach, how far an edge reaches past its
	 * node: --_eg for a gap's hit area, --_gm for a marker. Zero
	 * specificity, so each component's own rules (and a consumer's) win.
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
	 * A node array is normally not positioned, so this containing block is
	 * an ancestor's. A consumer who positions the array (position:
	 * relative) makes it the containing block: mid gaps keep their place,
	 * but edge gaps can then no longer reach outside the array and lie over
	 * its first and last node instead (see NodeArrayProperty).
	 *
	 * Row/column flow uses var(--row, 1) with the * 9999999 multiplier
	 * trick:
	 *   --_R = var(--row, 1)           → 1 in row, 0 in column
	 *   --_C = calc(1 - var(--row, 1)) → 1 in column, 0 in row
	 * Inside min(), + var(--_R) * 9999999px disables a column branch in
	 * row flow, + var(--_C) * 9999999px a row branch in column flow.
	 *
	 * Row flow has a sign, and every row position is a flow coordinate.
	 *
	 * A row can run either way: `direction: rtl` and `flex-direction:
	 * row-reverse` run it right to left, and `wrap-reverse` stacks its
	 * lines bottom up. Nothing here assumes left to right. --_d is the sign
	 * of the flow, +1 when the array advances to the right and -1 to the
	 * left. It is measured once per array by the array's flow box, whose
	 * left edge sits one pixel along the flow from the containing block's
	 * centre, so a gap reads it with a single anchor().
	 *
	 * Every row position is a flow coordinate: --_d times the x of an
	 * edge. Further along the flow is larger, so min() and max() clamp with
	 * no direction switch, and each quantity is written once. Only the
	 * inset turns back: a box [S, S + L] along the flow has its left edge
	 * at d * S when the flow runs right and at d * (S + L) when it runs
	 * left, which is min(d * S, d * (S + L)); --_e is that inset. It serves
	 * `left` and `right` alike: in `right`, anchor() measures from the
	 * containing block's right edge, which flips --_d and shifts every flow
	 * coordinate by the same amount, so every difference, min and max is
	 * unchanged.
	 *
	 * The size of these expressions is their cost: a custom property is
	 * substituted, as text, into every declaration that reads it, and the
	 * browser walks the result on every layout pass. Check an inset with
	 * scripts/css_expand.mjs after changing them; a few thousand
	 * characters is the bar.
	 *
	 *   --_d       the flow sign
	 *   --_cb-end  the containing block's edge the flow ends at
	 *   --_b-*     the boundary a consumer names, the containing block by
	 *              default (start and end are flow coordinates)
	 */
	:global(:where(.node-gap.positioned, .gap-marker)) {
		--_eg: var(--node-caret-edge-gap, 24px);
		--_gm: var(--node-caret-gap-min-size, 16px);
		--_R: var(--row, 1);
		--_C: calc(1 - var(--row, 1));
		--_s-t: anchor(var(--_ref) top, 9999999px);
		--_s-b: anchor(var(--_ref) bottom, 9999999px);
		--_x-t: anchor(var(--node-caret-extent, var(--_ref)) top, 9999999px);
		--_x-b: anchor(var(--node-caret-extent, var(--_ref)) bottom, 9999999px);
		--_x-l: anchor(var(--node-caret-extent, var(--_ref)) left, 9999999px);
		--_x-r: anchor(var(--node-caret-extent, var(--_ref)) right, 9999999px);
		--_d: sign(anchor(var(--_flow) left, 0px) - 50%);
		--_cb-end: calc(50% + var(--_d) * 50%);
		--_bc: anchor(
			var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) center,
			50%
		);
		--_bw: anchor-size(
			var(--node-caret-boundary-x, var(--node-caret-boundary, --_no-boundary)) width,
			100%
		);
		--_b-start: calc(var(--_d) * var(--_bc) - var(--_bw) / 2);
		--_b-end: calc(var(--_d) * var(--_bc) + var(--_bw) / 2);
	}

	/* The edge gap of a nested array, where an array around it flows the
	   same way (the flags are counted in svedit-nesting.css): it shares its
	   seam with a gap of that array. Its hit area and its marker keep to a
	   narrow band at its own node, which draws its line no further from its
	   node than that gap's line. The hit area is then widened on both sides
	   (--_hw, on its ::after) to the size of the smallest gap between two
	   nodes, so it covers the gap around it: along a shared line only the
	   place along the line decides which array a press takes, not how
	   exactly the press meets the line. Asked of the layout as it is now,
	   so an array that turns from a row into a column at a breakpoint
	   changes sides with it. */
	@container style(--row: 0) and style(--_svedit-in-column: 1) {
		:global(:where(.node-gap.positioned:is(.gap-before, .last):not(.empty))) {
			--_eg: var(--node-caret-nested-edge-gap, 8px);
			--_hw: max(
				0px,
				(var(--node-caret-gap-min-size, 16px) - var(--node-caret-nested-edge-gap, 8px)) / 2
			);
		}
		:global(:where(.gap-marker.gap-edge)) {
			--_gm: var(--node-caret-nested-edge-gap, 8px);
		}
	}
	@container style(--row: 1) and style(--_svedit-in-row: 1) {
		:global(:where(.node-gap.positioned:is(.gap-before, .last):not(.empty))) {
			--_eg: var(--node-caret-nested-edge-gap, 8px);
			--_hw: max(
				0px,
				(var(--node-caret-gap-min-size, 16px) - var(--node-caret-nested-edge-gap, 8px)) / 2
			);
		}
		:global(:where(.gap-marker.gap-edge)) {
			--_gm: var(--node-caret-nested-edge-gap, 8px);
		}
	}

	/*
	 * Between two siblings. Column flow centres on the whitespace, at least
	 * --_gm high (--_mid). Row flow: the next node is on the same row when
	 * its centre lies further along the flow than the previous node's by
	 * more than half the difference of their widths; this tells start-,
	 * centre- and end-aligned wrapping rows apart, and a row of overlapping
	 * nodes still reads as one row. A node that starts and ends inside the
	 * previous one reads as a wrap. On one row the box is centred on the
	 * whitespace (--_e1), at least --_gm along the flow; at a wrap it runs
	 * from the previous node's end to where each component puts it (--_e2).
	 *
	 * Nodes that overlap leave no whitespace, and the centre of the overlap
	 * lies inside the node painted on top. The box is then centred on the
	 * seam one sees: the leading edge of the next node, which paints over
	 * the previous one, or the trailing edge of the previous node while a
	 * consumer lifts it (--_pf is 1 then, set inline, see `lifts_previous`).
	 * Half the overlap, negative while the nodes overlap, moves the centre
	 * there; in whitespace that term is 0. In a column it is --_mid-t in
	 * `top` and --_mid-b in `bottom`, where the distances are measured from
	 * the other end and the sign of the overlap turns.
	 */
	:global(:where(.node-gap.positioned.gap-after:not(.last), .gap-marker.gap-mid)) {
		--_n-t: anchor(var(--_next) top);
		--_mid: calc((var(--_s-b) + var(--_n-t)) / 2 - var(--_gm) / 2);
		--_mid-t: calc(
			var(--_mid) + (1 - 2 * var(--_pf, 0)) * min(0px, (var(--_n-t) - var(--_s-b)) / 2)
		);
		--_mid-b: calc(
			var(--_mid) + (1 - 2 * var(--_pf, 0)) * max(0px, (var(--_n-t) - var(--_s-b)) / 2)
		);
		--_pc: anchor(var(--_ref) center, 9999999px);
		--_nc: anchor(var(--_next) center, 9999999px);
		--_pw: anchor-size(var(--_ref) width, 0px);
		--_nw: anchor-size(var(--_next) width, 0px);
		--_along: calc(var(--_d) * (var(--_nc) - var(--_pc)));
		--_same: max(0, sign(var(--_along) - abs(var(--_nw) - var(--_pw)) / 2 - 0.25px));
		--_pe: max(
			var(--_d) * anchor(var(--_ref) left, 9999999px),
			var(--_d) * anchor(var(--_ref) right, 9999999px)
		);
		--_ns: min(
			var(--_d) * anchor(var(--_next) left, 9999999px),
			var(--_d) * anchor(var(--_next) right, 9999999px)
		);
		--_e1: calc(
			var(--_d) *
				(
					(var(--_pe) + var(--_ns)) / 2 + (1 - 2 * var(--_pf, 0)) *
						min(0px, (var(--_ns) - var(--_pe)) / 2)
				) -
				max(var(--_gm), var(--_ns) - var(--_pe)) / 2
		);
		--_e2: min(var(--_d) * var(--_near), var(--_d) * var(--_far));
		--_e: calc(var(--_same) * var(--_e1) + (1 - var(--_same)) * var(--_e2));
	}
	/* Before the first node: from where the boundary allows, up to --_reach
	   before the node's start along the flow, and at least --_reach long by
	   reaching over the node when clamped. */
	:global(:where(.node-gap.positioned.gap-before:not(.empty), .gap-marker.gap-edge.first)) {
		--_b-t: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) top,
			0px
		);
		--_as: min(
			var(--_d) * anchor(var(--_ref) left, 9999999px),
			var(--_d) * anchor(var(--_ref) right, 9999999px)
		);
		--_o2: max(var(--_as) - var(--_reach), var(--_b-start));
		--_e: min(var(--_d) * var(--_o2), var(--_d) * max(var(--_as), var(--_o2) + var(--_reach)));
	}
	/* After the last node: from the node's end along the flow (--_ae) to
	   where each component ends it. A node that has overflowed the
	   containing block (a scrolled row) takes its box with it: --_ovz is 1
	   then, and lifts the boundary clamp. */
	:global(:where(.node-gap.positioned.gap-after.last, .gap-marker.gap-edge.last)) {
		--_b-b: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) bottom,
			0px
		);
		--_b-bt: anchor(
			var(--node-caret-boundary-y, var(--node-caret-boundary, --_no-boundary)) bottom,
			9999999px
		);
		--_ae: max(
			var(--_d) * anchor(var(--_ref) left, 9999999px),
			var(--_d) * anchor(var(--_ref) right, 9999999px)
		);
		--_ovz: max(0, sign(var(--_ae) - var(--_cb-end) + 0.5px));
		--_e: min(var(--_d) * var(--_near), var(--_d) * var(--_far));
	}

	/* Between two siblings: column centers vertically (at least --_gm
	   high), row spans the cross axis */
	:global(
		:where(.node-gap.positioned.gap-after:not(.last) .svedit-selectable, .gap-marker.gap-mid)
	) {
		top: min(
			calc(var(--_s-b) + var(--_R) * 9999999px),
			calc(var(--_mid-t) + var(--_R) * 9999999px),
			calc(var(--_x-t) + var(--_C) * 9999999px)
		);
		bottom: min(
			calc(var(--_n-t) + var(--_R) * 9999999px),
			calc(var(--_mid-b) + var(--_R) * 9999999px),
			calc(var(--_x-b) + var(--_C) * 9999999px)
		);
	}

	/* Before first node: col extends up, row spans the cross axis */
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
	}

	/* A nested edge's hit area, widened by --_hw along the flow on both
			   sides (see the band of a nested edge above). A box of its own, so
			   the widening follows the hit area wherever the layout has put it.
			   Zero, and so no box beyond the hit area, everywhere else. */
	:global(.node-gap.positioned .svedit-selectable::after) {
		content: '';
		position: absolute;
		inset: calc(var(--_hw, 0px) * var(--_C) * -1) calc(var(--_hw, 0px) * var(--_R) * -1);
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

	/* Along the flow axis: column spans the cross axis, row takes the flow
	   inset --_e. */
	:global(
		:where(
			.node-gap.positioned.gap-after .svedit-selectable,
			.node-gap.positioned.gap-before:not(.empty) .svedit-selectable,
			.gap-marker.gap-mid,
			.gap-marker.gap-edge
		)
	) {
		left: min(calc(var(--_x-l) + var(--_R) * 9999999px), calc(var(--_e) + var(--_C) * 9999999px));
		right: min(calc(var(--_x-r) + var(--_R) * 9999999px), calc(var(--_e) + var(--_C) * 9999999px));
	}

	/*
	 * Column flow, the common case, without the row terms. The insets above
	 * evaluate every row branch in column flow too, and each row branch
	 * reads the flow box (--_d, --_rg). The flow box is absolutely
	 * positioned, and in Chromium every anchor() lookup of a positioned
	 * anchor costs time that grows with the length of its array: at 6,000
	 * blocks it tripled the time of a keystroke and of Enter. In a column
	 * the row branches are disabled anyway, so these rules give the same
	 * boxes with no lookup of the flow box at all (NodeArrayProperty hides
	 * it in a column).
	 *
	 * The query matches a literal `--row: 0` only. Anything else, and
	 * browsers without style queries on custom properties, keep the full
	 * rules above, which are correct in every flow.
	 */
	@container style(--row: 0) {
		/* The quantities declared above that only a row reads. A marker declares
		   them on the box it positions, where each one is substituted again on
		   every layout pass. NodeGapMarkers resets its own. */
		:global(:where(.gap-marker)) {
			--_eg: initial;
			--_x-t: initial;
			--_x-b: initial;
			--_d: initial;
			--_cb-end: initial;
			--_bc: initial;
			--_bw: initial;
			--_b-start: initial;
			--_b-end: initial;
			--_pc: initial;
			--_nc: initial;
			--_pw: initial;
			--_nw: initial;
			--_along: initial;
			--_same: initial;
			--_pe: initial;
			--_ns: initial;
			--_e1: initial;
			--_e2: initial;
			--_e: initial;
			--_as: initial;
			--_o2: initial;
			--_ae: initial;
			--_ovz: initial;
		}
		:global(
			:where(.node-gap.positioned.gap-after:not(.last) .svedit-selectable, .gap-marker.gap-mid)
		) {
			top: min(var(--_s-b), var(--_mid-t));
			bottom: min(var(--_n-t), var(--_mid-b));
		}
		:global(
			:where(
				.node-gap.positioned.gap-before:not(.empty) .svedit-selectable,
				.gap-marker.gap-edge.first
			)
		) {
			top: max(var(--_b-t), calc(var(--_s-t) - var(--_reach)));
			bottom: var(--_s-t);
		}
		:global(
			:where(.node-gap.positioned.gap-after.last .svedit-selectable, .gap-marker.gap-edge.last)
		) {
			top: min(var(--_s-b), calc(var(--_b-bt) - var(--_reach)));
			bottom: max(var(--_b-b), calc(var(--_s-b) - var(--_reach)));
		}
		:global(
			:where(
				.node-gap.positioned.gap-after .svedit-selectable,
				.node-gap.positioned.gap-before:not(.empty) .svedit-selectable,
				.gap-marker.gap-mid,
				.gap-marker.gap-edge
			)
		) {
			left: var(--_x-l);
			right: var(--_x-r);
		}
	}

	/* ------------------------------------------------------------------ */
	/* Positioned: the gap's own                                           */
	/* ------------------------------------------------------------------ */

	/*
	 * Anchor references resolved from CSS variable names passed via
	 * inline style (see the shared geometry above). Keeps JS minimal and
	 * anchor() in CSS.
	 *
	 * --_c-end is where the array ends along the flow; a row gap at a wrap
	 * or after the last node runs on to it plus --_eg. Its fallbacks are
	 * the containing block's edges, which is the array when it is
	 * positioned; the max() makes them right in `right` too, where the
	 * two edges trade places.
	 */
	:global(.node-gap.positioned) {
		--_reach: var(--_eg);
		--_c-end: max(
			var(--_d) * anchor(var(--_array) left, 0%),
			var(--_d) * anchor(var(--_array) right, 100%)
		);
	}

	:global(.node-gap.positioned .svedit-selectable) {
		user-select: none;
		pointer-events: auto;
		position: absolute;
		position-anchor: var(--_ref);
		position-visibility: anchor-visible;
		/* Deeper arrays on top, so a nested array's gaps stay above the nodes
		   its outer arrays lift. */
		z-index: calc(var(--node-caret-gap-z-index, 1) + var(--svedit-depth));
		/* The arrow, not the text cursor of the editing surface around it:
		   gap lines of nested arrays lie a few pixels apart, and the arrow
		   has a tip to aim with, where the text cursor has no clear point. */
		cursor: default;
	}

	:global(.node-gap.positioned .svedit-selectable[data-sent-to-back]) {
		z-index: 0;
	}

	/* Between two siblings, at a row wrap: from the previous node's end to
	   the array's end plus --_eg, no further than the containing block,
	   and at least --_eg long, reaching back over the previous node where
	   it is flush with the end. */
	:global(.node-gap.positioned.gap-after:not(.last)) {
		--_far: min(max(var(--_c-end), var(--_pe)) + var(--_eg), var(--_cb-end));
		--_near: min(var(--_pe), var(--_cb-end) - var(--_eg));
	}
	:global(.node-gap.positioned.gap-after:not(.last) .svedit-selectable) {
		min-height: calc(var(--_gm) * var(--_C));
		min-width: calc(var(--_gm) * var(--_R));
		/* min-height: max(calc(var(--_gm) * var(--_C)), calc(anchor-size(var(--_ref) height, 100%) * var(--_R)));
		min-width: max(calc(var(--_gm) * var(--_R)), calc(anchor-size(var(--_ref) width, 100%) * var(--_C))); */
	}

	/* After last node, row: from the node's end to the array's end plus
	   --_eg, no further than the boundary (unless the node has overflowed
	   the containing block, where the gap follows it), and at least --_eg
	   long by reaching back over the node.

	   When the node before the last one starts further along the flow
	   than the last node ends (--_bl-s), the gap stops at that node's
	   start instead: in layouts where nodes overlap vertically across
	   columns (e.g. a staggered two-column grid), that node can sit in
	   the whitespace, and the gap would cover it (MUST RULE 2). The
	   * 9999 multiplier disables that clamp when the node starts before
	   the last node's end, as it does in a single row. */
	:global(.node-gap.positioned.gap-after.last) {
		--_bl-s: min(
			var(--_d) * anchor(var(--_bl, --_no-before-last) left, 9999999px),
			var(--_d) * anchor(var(--_bl, --_no-before-last) right, 9999999px)
		);
		--_far: min(
			max(var(--_c-end), var(--_ae)) + var(--_eg),
			var(--_b-end) + var(--_ovz) * 9999999px,
			var(--_bl-s) + max(0px, var(--_ae) - var(--_bl-s) + 0.5px) * 9999
		);
		--_near: min(var(--_ae), var(--_far) - var(--_eg));
	}
	:global(.node-gap.positioned.gap-after.last .svedit-selectable) {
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
