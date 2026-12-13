<script lang="ts">
	import { getContext, setContext, untrack } from 'svelte';
	import NodeArrayItem from './NodeArrayItem.svelte';
	import {
		calculate_fragment_ranges,
		copy_name,
		owner_name_of,
		paths_equal,
		fits_cardinality
	} from '@svedit/core';
	import { root_path } from '@svedit/core';
	import { Stable } from './stable.svelte.js';
	import { EMPTY_KEY, NodeArrayState } from './node_visibility.svelte.js';
	import DefaultNodeGap from './NodeGap.svelte';
	import DefaultNodeGapMarkers from './NodeGapMarkers.svelte';
	import type {
		NodeArray,
		NodeArrayPropertyProps,
		NodeArrayAttachmentContext,
		Attachment,
		NodeArrayRenderContext,
		NodeRenderContext,
		SveditRenderContext
	} from './types.js';

	const NO_ANNOTATIONS: NodeArrayAttachmentContext[] = [];
	const svedit = getContext<SveditRenderContext>('svedit');
	const owner = getContext<NodeRenderContext | undefined>('node_anchor');
	// The trailing and empty-array gaps are no item's, even in a node
	// component without a Node
	setContext('node_item', undefined);
	let NodeGap = $derived(svedit.session.config.system_components?.node_gap ?? DefaultNodeGap);
	let NodeGapMarkers = $derived(
		svedit.session.config.system_components?.node_gap_markers ?? DefaultNodeGapMarkers
	);

	let {
		path,
		tag = 'div',
		class: css_class,
		style = '',
		...rest
	}: NodeArrayPropertyProps = $props();

	let anchored = $derived(owner?.anchored ?? true);
	// Rooted at the owning node, so index shifts of the owner don't re-read it
	const root = new Stable(() => root_path(path, owner), paths_equal);
	let rooted = $derived(root.current);
	let value: NodeArray = $derived(svedit.session.get(rooted));
	// The array is known by its id, `<name of its node>__<property>`, never
	// by its path: the id names its anchors and registers its element
	// (DomIndex), and no insert above the array changes it. Stable, so the
	// index shifts of the owner don't reach what reads it.
	const owner_name = new Stable(() => owner_name_of(svedit.session, path, owner));
	let property = $derived(String(rooted[rooted.length - 1]));
	let array_id = $derived(`${owner_name.current}__${property}`);
	let placeholder_key = $derived(`__ph-${array_id}`);
	let count = $derived(value.nodes.length);
	// Cardinality from the schema (min_items / max_items). A full array has
	// no room for another node, so its gaps and markers offer no insertion
	// point; at-min lets consumers style an array that can't lose a node.
	let definition = $derived(svedit.session.inspect(rooted));
	let full = $derived(!fits_cardinality(definition, count + 1, count));
	let at_min = $derived(!fits_cardinality(definition, count - 1, count));
	// The `focused` class follows a node selection in this array. CSS uses it
	// to hide the empty-array gap's <br>, so it is no second arrow-key stop.
	let node_selection = $derived.by(() => {
		const selection = svedit.session.selection_in(rooted.slice(0, -1));
		return selection?.type === 'node' && paths_equal(selection.path, path) ? selection : null;
	});
	// One active array per axis (see core's nesting.ts). The document's
	// top-level arrays stand in while the selection is in no array.
	const is_top_level = untrack(() => path.every((segment) => typeof segment !== 'number'));
	let active = $derived(
		svedit.visibility_registry.is_active(array_id) ||
			(is_top_level && !svedit.visibility_registry.has_active_array)
	);
	// Keyed by the nodes' names: the id, or `<id>__<k>` for a node the
	// document references more than once (see `node_key_of`). While nothing
	// is shared the ids are the keys. The array is read from the session
	// here, not through `value`: when a copy number changes, the session
	// notifies the node that holds the mount, and its array is the same object.
	let keys = $derived.by((): readonly string[] => {
		const session = svedit.session;
		const ids = (session.get(rooted) as NodeArray).nodes;
		if (!session.shares_nodes) return ids;
		// eslint-disable-next-line svelte/prefer-svelte-reactivity -- Non-reactive local map.
		const ordinals = new Map<string, number>();
		return ids.map((id) => {
			const ordinal = ordinals.get(id) ?? 0;
			ordinals.set(id, ordinal + 1);
			return copy_name(id, session.copy_number(owner_name.current, property, id, ordinal));
		});
	});
	// Neighbors, ends and visibility of the items, by key
	const items = new NodeArrayState();
	// The server runs no effects, and its markup carries the end classes too
	items.set_keys(untrack(() => keys));
	$effect.pre(() => {
		const next_keys = keys;
		untrack(() => items.set_keys(next_keys));
	});
	// Nodes are grouped by the (mutually exclusive) marks wrapping them
	let fragments = $derived(calculate_fragment_ranges(count, value.marks));
	// Every node reads the ranges covering it, so they live in their own
	// state, which changes only along with them, not with every array change
	const marks = new Stable(() => value.marks, ranges_equal);
	const annotations = new Stable(() => value.annotations, ranges_equal);

	// Array changes remap the ranges, which then are new but often equal
	function ranges_equal(a: Attachment[], b: Attachment[]): boolean {
		return (
			a.length === b.length &&
			a.every(
				(range, index) =>
					range.start_offset === b[index].start_offset &&
					range.end_offset === b[index].end_offset &&
					range.node_id === b[index].node_id
			)
		);
	}

	function attachment_context(
		range: Attachment,
		index: number,
		node_index: number
	): NodeArrayAttachmentContext {
		const is_start = node_index === range.start_offset;
		const is_end = node_index === range.end_offset - 1;
		return {
			...range,
			index,
			node: svedit.session.get(range.node_id),
			is_start,
			is_middle: !is_start && !is_end,
			is_end
		};
	}

	function covering(ranges: Attachment[], node_index: number): NodeArrayAttachmentContext[] {
		const result: NodeArrayAttachmentContext[] = [];
		ranges.forEach((range, index) => {
			if (range.start_offset <= node_index && node_index < range.end_offset) {
				result.push(attachment_context(range, index, node_index));
			}
		});
		return result;
	}

	/** The single mark wrapping a node, if any (marks are mutually exclusive). */
	function mark_for(node_index: number): NodeArrayAttachmentContext | null {
		return marks.current.length ? (covering(marks.current, node_index)[0] ?? null) : null;
	}

	/** All annotations covering a node. Annotations never wrap nodes. */
	function annotations_for(node_index: number): NodeArrayAttachmentContext[] {
		return annotations.current.length ? covering(annotations.current, node_index) : NO_ANNOTATIONS;
	}

	// Lets items, nodes and gaps self-serve their position and covering ranges
	setContext<NodeArrayRenderContext>('node_array_meta', {
		get length() {
			return count;
		},
		get path() {
			return path;
		},
		get array_id() {
			return array_id;
		},
		get placeholder_key() {
			return placeholder_key;
		},
		get anchored() {
			return anchored;
		},
		get node_selection() {
			return node_selection;
		},
		get active() {
			return active;
		},
		get full() {
			return full;
		},
		// Checked before mark_for and annotations_for, so items only depend on
		// their index while ranges exist
		get has_ranges() {
			return marks.current.length > 0 || annotations.current.length > 0;
		},
		get NodeGap() {
			return NodeGap;
		},
		items,
		mark_for,
		annotations_for
	});
</script>

<!-- The node_array anchor positions the last insertion point of horizontal layouts, based on the right edge of the container -->
<svelte:element
	this={tag}
	class={css_class}
	class:focused={!!node_selection}
	class:is-full={full}
	class:at-min={at_min}
	data-type="node_array"
	data-array-id={array_id}
	style="{anchored ? `anchor-name: --a-${array_id};` : ''}{style ? ` ${style}` : ''}"
	{...rest}
	{@attach svedit.visibility_registry.track_array(items)}
	{@attach (el: HTMLElement) => svedit.dom_index.register_array(el, array_id, () => path)}
>
	{#if svedit.editable && anchored}
		<!--
			The array's flow box, which the row gaps and markers read their flow
			direction and reference gap from (see the styles below). The first
			child, so it is laid out before every box that anchors to it. Never
			empty: Chrome treats an empty non-editable element as a caret stop.
		-->
		<div
			class="svedit-array-flow"
			class:pair={count >= 2}
			aria-hidden="true"
			contenteditable="false"
			style="anchor-name: --flow-{array_id}; --_array: --a-{array_id}; --_f: {count
				? `--n-${keys[0]}`
				: `--a-${array_id}`};{count >= 2 ? ` --_s: --n-${keys[1]};` : ''}"
		>
			<span></span>
		</div>
	{/if}
	{#if count === 0 && svedit.editable}
		<div
			class="empty-node-placeholder"
			data-type="node"
			style="anchor-name: --n-{placeholder_key};"
			{@attach svedit.visibility_registry.track_node(items, EMPTY_KEY)}
			{@attach (el: HTMLElement) =>
				svedit.dom_index.register_placeholder(el, array_id, () => [...path, 0])}
		>
			<NodeGap array_path={path} offset={0} count={0} empty {full} />
		</div>
	{/if}
	{#snippet render_nodes(start: number, end: number)}
		{#each keys.slice(start, end) as key, slice_index (key)}
			<NodeArrayItem {key} index={start + slice_index} array_path={path} {count} />
		{/each}
	{/snippet}
	{#each fragments as fragment, fragment_index (fragment_index)}
		{@const MarkComponent =
			fragment.type === 'mark'
				? svedit.session.config.node_components[svedit.session.get(fragment.node_id!).type]
				: null}
		{#if MarkComponent}
			<!-- The first fragment always starts at 0: its nodes don't depend on the fragment -->
			<MarkComponent path={[...path, 'marks', fragment.mark_index, 'node_id']}>
				{@render render_nodes(fragment_index && fragment.start_offset, fragment.end_offset)}
			</MarkComponent>
		{:else}
			{@render render_nodes(fragment_index && fragment.start_offset, fragment.end_offset)}
		{/if}
	{/each}
	{#if count > 0}
		<NodeGap array_path={path} offset={count} {count} {full} />
	{/if}
	{#if svedit.editable && NodeGapMarkers}
		<NodeGapMarkers {path} {count} {full} />
	{/if}
</svelte:element>

<style>
	/*
	 * A node array is not positioned: the gap chrome inside it (gaps,
	 * markers, the flow box) is absolutely positioned against an ancestor
	 * and anchored to the array and its nodes, and an element can only
	 * anchor to descendants of its containing block. Zero specificity, so
	 * it only states the default. A consumer who positions an array
	 * (position: relative) makes it the chrome's containing block: gaps
	 * between nodes keep their place, but the gaps and markers before the
	 * first and after the last node can no longer reach outside the array
	 * and lie over those nodes instead. To give an array a positioned box,
	 * e.g. for an absolutely positioned empty placeholder, position a
	 * wrapper around it (the demo's Story does this for its buttons).
	 */
	:where([data-type='node_array']) {
		position: static;
	}

	/*
	 * The array's flow, measured once (read by row flow only).
	 *
	 * A hidden box the gaps and markers of a row array read from. Its left
	 * edge sits one pixel along the flow from the containing block's centre,
	 * so `sign(anchor(flow left) - 50%)` is the flow's sign, one anchor():
	 * +1 when the array advances to the right, -1 to the left
	 * (`flex-direction: row-reverse`, or `direction: rtl`). Its width is the
	 * reference gap, the whitespace between the first two nodes, which a
	 * marker at a wrap or after the last node is narrowed to (the minimum
	 * gap when the two do not share a row).
	 *
	 * The sign comes from the first two nodes when they share a row (they
	 * do not overlap along it, with half a pixel of tolerance; the second
	 * lies further along) and from the writing direction otherwise: the
	 * first node's self-end minus its self-start, read in this box's
	 * direction, which is the array's (the array's own box when it is
	 * empty), or the array's own when the first node has no width; a zero
	 * sign (no width anywhere) counts as +1, so the gaps never collapse
	 * onto the whole containing block. Both are odd under reflection, so
	 * in `right`, where every anchor() is measured from the other edge, the
	 * sign flips and the two
	 * insets agree. The reference gap takes each node's nearer and further
	 * edge (min and max of left and right), which also swap there.
	 *
	 * A known limit: the writing direction follows `direction`, not
	 * `flex-direction`. A `row-reverse` row whose first two nodes do not
	 * share a line (a lone node, or the second wrapped away) reads as
	 * running the writing direction's way, so its gaps are mirrored until
	 * a second node joins the first one's line.
	 *
	 * Why a box and not a custom property on the array: a custom property
	 * holding anchor() is not evaluated where it is declared but
	 * substituted, as text, into every declaration that reads it, and read
	 * in a dozen places per gap it multiplied every inset into tens of
	 * thousands of characters. Measured here, the sign is one anchor()
	 * away. Positioned before the gaps, in the same containing block, so it
	 * is laid out before them. The array's own anchors fall back to the
	 * containing block, which is the array itself when it is positioned.
	 */
	.svedit-array-flow {
		position: absolute;
		visibility: hidden;
		pointer-events: none;
		margin: 0;
		padding: 0;
		border: 0;
		min-width: 0;
		top: 0;
		height: 0;
		overflow: hidden;
		--_wd: sign(
			2 *
				sign(
					(anchor(var(--_f) self-end, 1px) - anchor(var(--_f) self-start, 0px)) * 1000 +
						anchor(var(--_array) self-end, 1px) - anchor(var(--_array) self-start, 0px)
				) +
				1
		);
		--_d: var(--_wd);
		--_rg: 0px;
		left: calc(50% + var(--_d) * 1px);
		right: calc(50% + var(--_d) * 1px - var(--_rg));
	}
	.svedit-array-flow.pair {
		--_fl: anchor(var(--_f) left, 0px);
		--_fr: anchor(var(--_f) right, 0px);
		--_sl: anchor(var(--_s) left, 0px);
		--_sr: anchor(var(--_s) right, 0px);
		--_room: max(
			min(var(--_sl), var(--_sr)) - max(var(--_fl), var(--_fr)),
			min(var(--_fl), var(--_fr)) - max(var(--_sl), var(--_sr))
		);
		--_pair: max(0, sign(var(--_room) + 0.5px));
		--_d: sign(
			var(--_pair) * (var(--_sl) + var(--_sr) - var(--_fl) - var(--_fr)) + var(--_wd) * 1px
		);
		/* Nodes that do not share a row (one per row, a single column)
		   leave no gap to measure. That is not a zero gap, where markers
		   straddle their seams: the markers take the minimum gap and sit
		   clear of the node, like an edge marker. */
		--_rg: calc(
			var(--_pair) * max(0px, var(--_room)) + (1 - var(--_pair)) *
				var(--node-caret-gap-min-size, 16px)
		);
	}
	/* No column inset reads the flow box (see the column rules in
	   NodeGap), so a column has no box and no anchor name to look up */
	@container style(--row: 0) {
		.svedit-array-flow {
			display: none;
		}
	}

	/* position: relative makes this the containing block for the gap's
	   .svedit-selectable, which fills it via inset:0. You may override to
	   position: absolute, e.g. so an empty array doesn't occupy flow
	   space; it is still a containing block. Then also position a wrapper
	   around the node array (not the array itself, see above), so this
	   placeholder's inset:0 resolves against it. */
	:where(.empty-node-placeholder) {
		position: relative;
		inset: 0;
		min-height: 40px;
		min-width: 24px;
		cursor: pointer;
	}
</style>
