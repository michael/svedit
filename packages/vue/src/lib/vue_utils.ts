import { computed, normalizeStyle } from 'vue';
import type { ComputedRef } from 'vue';
import { paths_equal, root_path } from '@svedit/core';
import type { DocumentPath, NodeId } from './types.js';

function hyphenate(str: string): string {
	return str.replace(/\B([A-Z])/g, '-$1').toLowerCase();
}

/**
 * Converts a Vue style binding (string, object or array of those) into an
 * inline style string, so library components can prepend their own
 * declarations (e.g. anchor-name) and hand the browser one cssText.
 */
export function style_to_string(style: unknown): string {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const normalized = normalizeStyle(style as any);
	if (!normalized) return '';
	if (typeof normalized === 'string') return normalized;
	return Object.entries(normalized)
		.filter(([, value]) => value !== null && value !== undefined && value !== '')
		.map(([key, value]) => `${key.startsWith('--') ? key : hyphenate(key)}: ${value};`)
		.join(' ');
}

/**
 * Item keys of a node array: node id and occurrence (`a:0`, `b:0`, `a:1`),
 * so repeated references keep stable keys. One pass over the ids, not one
 * count of earlier occurrences per item.
 */
export function item_keys(node_ids: readonly NodeId[]): string[] {
	const occurrences = new Map<NodeId, number>();
	return node_ids.map((id) => {
		const occurrence = occurrences.get(id) ?? 0;
		occurrences.set(id, occurrence + 1);
		return `${id}:${occurrence}`;
	});
}

/**
 * A path rooted at the node rendering it (see root_path), as a computed that
 * keeps its value while the rooted path stays equal. Values read through it
 * depend on the owning node, not on the slot of its index, so index shifts
 * (a delete or insert before it) don't notify them.
 */
export function rooted_path(
	path: () => DocumentPath,
	owner: { id: NodeId | undefined; path: DocumentPath } | undefined
): ComputedRef<DocumentPath> {
	let last: DocumentPath | undefined;
	return computed(() => {
		const id = owner?.id;
		const next = root_path(path(), id === undefined ? undefined : { id, path: owner!.path });
		if (last && paths_equal(last, next)) return last;
		return (last = next);
	});
}
