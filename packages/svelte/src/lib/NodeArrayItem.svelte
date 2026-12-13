<script lang="ts">
	import { getContext, setContext } from 'svelte';
	import UnknownNode from './UnknownNode.svelte';
	import { copy_id } from '@svedit/core';
	import type {
		DocumentPath,
		NodeArrayAttachmentContext,
		NodeArrayRenderContext,
		NodeItemContext,
		SveditRenderContext
	} from './types.js';

	/**
	 * A node of a node array and the gap before it. The item stays with its
	 * node (keyed by the node's name) while its index shifts, and lets the
	 * node and gap identify it by key (see Node.svelte), so a shift only
	 * updates what reads the index.
	 */
	const NO_ANNOTATIONS: NodeArrayAttachmentContext[] = [];
	const svedit = getContext<SveditRenderContext>('svedit');
	const node_array = getContext<NodeArrayRenderContext>('node_array_meta');
	let {
		key,
		index,
		array_path,
		count
	}: { key: string; index: number; array_path: DocumentPath; count: number } = $props();

	// The node's id is read off the item's key, which the item keeps: read
	// from the array at its index, every item would re-read on every change
	let node = $derived(svedit.session.get(copy_id(key)));
	let Component = $derived(svedit.session.config.node_components[node.type] ?? UnknownNode);
	let path = $derived([...array_path, index]);
	// Only read the index while ranges exist
	let mark = $derived(node_array.has_ranges ? node_array.mark_for(index) : null);
	let annotations = $derived(
		node_array.has_ranges ? node_array.annotations_for(index) : NO_ANNOTATIONS
	);

	setContext<NodeItemContext>('node_item', {
		get key() {
			return key;
		},
		get node() {
			return node;
		},
		get index() {
			return index;
		},
		get path() {
			return path;
		}
	});
</script>

<node_array.NodeGap {array_path} offset={index} {count} full={node_array.full} />
<Component {path} {mark} {annotations} />
