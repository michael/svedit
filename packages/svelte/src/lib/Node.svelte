<script lang="ts">
	import { getContext, setContext } from 'svelte';
	import { node_key_of, paths_equal, selection_holds } from '@svedit/core';
	import { FIRST, LAST, SECOND } from './node_visibility.svelte.js';
	import { Stable } from './stable.svelte.js';
	import type {
		NodeArrayAttachmentContext,
		NodeArrayRenderContext,
		NodeItemContext,
		NodeProps,
		NodeRenderContext,
		SveditRenderContext
	} from './types.js';

	const svedit = getContext<SveditRenderContext>('svedit');
	const node_array = getContext<NodeArrayRenderContext | undefined>('node_array_meta');
	const item = getContext<NodeItemContext | undefined>('node_item');
	// Nodes inside this one are not the item
	setContext('node_item', undefined);

	let { path, children, tag = 'div', class: css_class, style = '', ...rest }: NodeProps = $props();

	// The node array item this node renders (passed its item's path).
	// Everything then follows the item's key and node id, so an index shift
	// changes nothing the node renders.
	const tracker = new Stable(() =>
		item && (item.path === path || paths_equal(item.path, path)) ? item : null
	);
	let node = $derived(tracker.current ? tracker.current.node : svedit.session.get(path));
	// The node's name: it names the anchors and the element, and registers the
	// element for the lookups between the DOM and the document (DomIndex). No
	// insert elsewhere changes it, which a path does.
	let key = $derived(tracker.current ? tracker.current.key : node_key_of(svedit.session, path));
	// Identifies the item for selection pins
	let pin = $derived(tracker.current ? tracker.current.key : undefined);
	// Outside node arrays nodes always carry their anchor name, else while
	// near the viewport, pinned by the selection, or as one of the first two
	// nodes of an anchored array.
	let anchored = $derived.by(() => {
		const own = tracker.current;
		if (!own) return true;
		const { items } = node_array!;
		return (
			items.near.has(own.key) ||
			svedit.visibility_registry.is_pinned(pin!) ||
			(node_array!.anchored && ((items.ends.get(own.key) ?? 0) & (FIRST | SECOND)) !== 0)
		);
	});
	// The node's anchor names, applied by the rule below: --node-anchor is
	// the reference box gaps, markers and selection overlays position
	// against, --node-box an opt-in name for the node element (see the
	// styles). Inherited, so a component can move the reference box to a
	// descendant.
	const anchor_vars = (name: string) => `--node-anchor: --n-${name}; --node-box: --box-${name};`;
	// Marks the node inside a node selection, whose native highlight is
	// hidden. Read from the node's array by key, so a node selection moving
	// in a large array updates only the nodes entering or leaving it.
	let selected = $derived(!!pin && node_array!.items.is_selected(pin));
	// A selected node gets its selection frame while it is named
	$effect(() => {
		if (!selected || !anchored) return;
		const name = key;
		const frames = svedit.visibility_registry.selection_frames;
		frames.add(name);
		return () => frames.delete(name);
	});
	// Marks the node the selection lies inside, at any depth, and the nodes
	// on either side of a node caret. Items read their pins, so only the
	// nodes whose state flips update; the few nodes outside node arrays
	// (the root, nodes of node properties) check the selection path.
	let holds_selection = $derived(
		pin
			? svedit.visibility_registry.holds_selection(pin)
			: selection_holds(svedit.session.selection, path)
	);
	let caret_side = $derived(pin ? svedit.visibility_registry.caret_side(pin) : null);
	// The properties of this node carry their anchor names along with it,
	// and root their paths at it
	setContext<NodeRenderContext>('node_anchor', {
		get anchored() {
			return anchored;
		},
		get id() {
			return node.id;
		},
		get key() {
			return key;
		},
		get path() {
			return path;
		}
	});

	// Marks and annotations covering this node become classes:
	// `mark-<type>`/`anno-<type>`, plus `-start`/`-end` on the first/last
	// covered node, so ranges (including data-only annotations) can be
	// styled with pure CSS. Node components also receive them as props.
	let classes = $derived.by(() => {
		if (!node_array) return '';
		let result = '';
		const own = tracker.current;
		if (own) {
			const ends = node_array.items.ends.get(own.key) ?? 0;
			if (ends & FIRST) result += ' first';
			if (ends & LAST) result += ' last';
		} else {
			const index = path.at(-1);
			if (index === 0) result += ' first';
			if (index === node_array.length - 1) result += ' last';
		}
		if (!node_array.has_ranges) return result;
		const index = own ? own.index : (path.at(-1) as number);
		const add = (range: NodeArrayAttachmentContext | null, prefix: string) => {
			const type = range?.node?.type;
			if (!type) return;
			result += ` ${prefix}-${type}`;
			if (range.is_start) result += ` ${prefix}-${type}-start`;
			if (range.is_end) result += ` ${prefix}-${type}-end`;
		};
		add(node_array.mark_for(index), 'mark');
		for (const annotation of node_array.annotations_for(index)) add(annotation, 'anno');
		return result;
	});
</script>

<svelte:element
	this={tag}
	id={key}
	class="node-{node.type} {css_class}{classes}"
	data-node-id={node.id}
	data-type="node"
	data-selected={selected ? '' : undefined}
	data-holds-selection={holds_selection ? '' : undefined}
	data-caret-before={caret_side === 'before' ? '' : undefined}
	data-caret-after={caret_side === 'after' ? '' : undefined}
	style="{anchored ? anchor_vars(key) : ''}{style}"
	{...rest}
	{@attach (el: HTMLElement) => {
		const own = tracker.current;
		return svedit.visibility_registry.track_node(own && node_array!.items, own?.key ?? '', pin)(el);
	}}
	{@attach (el: HTMLElement) => svedit.dom_index.register_node(el, key, () => path)}
>
	{@render children()}
</svelte:element>

<style>
	[data-type='node'] {
		/** any other position than static will break the anchor positioning of node gaps and node gap-marker */
		/* For developers who need to position their node with `position: absolute` or `position: relative`, they need to wrap their node in a div */
		position: static !important;
	}

	/*
	 * A node is named by --node-anchor, set inline while it carries its
	 * anchor name (near the viewport, pinned by the selection, or one of
	 * the first two nodes of an anchored array). Zero specificity, so a
	 * node component can move the reference box to a descendant in plain
	 * CSS, for a node whose own box is not where it takes part in the flow
	 * (a tab whose head sits in a strip):
	 *
	 *   .tab { anchor-name: var(--node-box); }
	 *   .tab > .tab-head { anchor-name: var(--node-anchor); }
	 *
	 * --node-box names the node element itself and is applied only where a
	 * component asks for it, since every anchor name costs each layout
	 * pass. Both reset to none on every node, so a node without its own
	 * names never takes its parent's. --node-caret-extent (see
	 * NodeGapMarkers) is reset too: it applies to the array it is set on,
	 * never to an array nested inside one of its nodes.
	 */
	:global(:where([data-type='node'])) {
		--node-anchor: none;
		--node-box: none;
		--node-caret-extent: initial;
		anchor-name: var(--node-anchor);
	}
</style>
