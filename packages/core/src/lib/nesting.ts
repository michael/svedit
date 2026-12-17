/**
 * What a gap needs from the document to be placed: the nodes a selection
 * pins, and whether a gap has the nodes near that it is placed against.
 *
 * Every node array offers its gaps wherever the selection is. Where gaps
 * of arrays nested in each other share a seam, CSS tells them apart (see
 * docs/insertion-geometry.md).
 *
 * @module
 */

import { array_id_of, caret_side, node_key_at, node_keys_of } from './utils.js';
import type { NameSource, Selection } from './types.js';

/**
 * Why an item is pinned: it holds the selection (`holds`, see
 * selection_holds), lies inside a node selection (`selected`, or
 * `selected_end` for its first and last item), lies next to a node caret
 * (`caret_before` / `caret_after`, see caret_side), or borders an expanded
 * node selection (`pinned`). All but `selected` keep the item's anchor
 * name wherever it is; the items inside a node selection are named only
 * while near the viewport, so selecting thousands of nodes costs what the
 * visible ones cost.
 */
export type SelectionPin =
	'pinned' | 'selected' | 'selected_end' | 'holds' | 'caret_before' | 'caret_after';

/**
 * The items holding or containing a selection, by item key, which keep
 * their anchor names wherever they are: the items along the selection path
 * (which hold it), and the items around a node selection, of which the ones
 * inside are selected and the two around a node caret mark its sides.
 */
export function get_selection_pins(
	selection: Selection | null,
	source: NameSource
): Map<string, SelectionPin> {
	return selection_pins(selection, source, false);
}

/**
 * get_selection_pins without the `selected` items: the items that keep
 * their anchor names wherever they are. The items between the two ends of
 * a node selection are left out, so a selection of thousands of nodes
 * lists four items here; `selected_keys` gives the selected ones.
 */
export function get_anchor_pins(
	selection: Selection | null,
	source: NameSource
): Map<string, SelectionPin> {
	return selection_pins(selection, source, true);
}

function selection_pins(
	selection: Selection | null,
	source: NameSource,
	anchored_only: boolean
): Map<string, SelectionPin> {
	const pins = new Map<string, SelectionPin>();
	if (!selection) return pins;
	const path = selection.path;
	try {
		for (let index = 1; index < path.length; index++) {
			const segment = path[index];
			if (typeof segment !== 'number') continue;
			const key = node_key_at(source, path.slice(0, index), segment);
			if (key !== undefined) pins.set(key, 'holds');
		}
		if (selection.type === 'node') {
			const start = Math.min(selection.anchor_offset, selection.focus_offset);
			const end = Math.max(selection.anchor_offset, selection.focus_offset);
			const keys = node_keys_of(source, path);
			const indexes = anchored_only
				? new Set([start - 1, start, end - 1, end])
				: Array.from({ length: end - start + 2 }, (_, offset) => start - 1 + offset);
			for (const index of indexes) {
				if (index < 0 || index >= keys.length) continue;
				const side = start === end ? caret_side(selection, [...path, index]) : null;
				const pin: SelectionPin =
					index >= start && index < end
						? index === start || index === end - 1
							? 'selected_end'
							: 'selected'
						: side
							? `caret_${side}`
							: 'pinned';
				pins.set(keys[index], pin);
			}
		}
	} catch {
		// A selection that no longer resolves (e.g. after `session.doc = ...`) pins nothing more
	}
	return pins;
}

/**
 * The gaps that hold the endpoints of a node selection, each by the key of
 * the item after it; `end_key` stands for the gap after the last item (and
 * the gap of an empty array). A gap is known by that key, never by its
 * offset, so a selection that moves touches the gaps it leaves and enters
 * and no others.
 */
export function selection_endpoint_keys(
	selection: { anchor_offset: number; focus_offset: number } | null,
	keys: readonly string[],
	end_key: string
): string[] {
	if (!selection) return [];
	const anchor = keys[selection.anchor_offset] ?? end_key;
	const focus = keys[selection.focus_offset] ?? end_key;
	return anchor === focus ? [anchor] : [anchor, focus];
}

/** The keys of the items a node selection selects in its array, in document order. */
export function selected_keys(
	selection: { anchor_offset: number; focus_offset: number } | null,
	keys: readonly string[]
): string[] {
	if (!selection) return [];
	return keys.slice(
		Math.min(selection.anchor_offset, selection.focus_offset),
		Math.max(selection.anchor_offset, selection.focus_offset)
	);
}

/** What a node selection marks, see node_selection_marks. */
export type NodeSelectionMarks = {
	/** The id of the array the selection lies in, null without a node selection */
	array_id: string | null;
	/** The keys of the selected items */
	selected: ReadonlySet<string>;
	/** The gaps of that array holding the selection's endpoints, see selection_endpoint_keys */
	endpoints: readonly string[];
};

const NO_MARKS: NodeSelectionMarks = { array_id: null, selected: new Set(), endpoints: [] };

/**
 * What a node selection marks in the document: the selected items and the
 * gaps holding its endpoints, by key, and the array they lie in. A pure
 * function of the selection and the document, so whoever asks, and
 * whenever, gets what the session says.
 */
export function node_selection_marks(
	selection: Selection | null,
	source: NameSource,
	end_key: string
): NodeSelectionMarks {
	if (selection?.type !== 'node') return NO_MARKS;
	try {
		const keys = node_keys_of(source, selection.path);
		return {
			array_id: array_id_of(source, selection.path),
			selected: new Set(selected_keys(selection, keys)),
			endpoints: selection_endpoint_keys(selection, keys, end_key)
		};
	} catch {
		// A selection that no longer resolves (e.g. after `session.doc = ...`) marks nothing
		return NO_MARKS;
	}
}

/** Where a gap is in its array: its only one, before the first node, after the last, or between two. */
export type GapKind = 'empty' | 'first' | 'last' | 'mid';

/**
 * Whether a gap is near enough to the viewport to get a box. A gap between
 * two nodes needs both near. An edge gap needs its node near and at the
 * array's edge: a scrolled row hides the edge gap of a node that has not
 * reached the edge, which no intersection with the viewport tells. `is_near`
 * answers for the node before or after the gap (the placeholder is after
 * an empty array's gap); it and `edge` are asked only for what the kind
 * needs, so a reactive caller depends on nothing else.
 */
export function should_position_gap(
	kind: GapKind,
	is_near: (side: 'before' | 'after') => boolean,
	edge: () => { first: boolean; last: boolean } | undefined
): boolean {
	if (kind === 'empty') return is_near('after');
	if (kind === 'first') return is_near('after') && edge()?.first === true;
	if (kind === 'last') return is_near('before') && edge()?.last === true;
	return is_near('before') && is_near('after');
}
