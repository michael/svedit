/**
 * Caret affinity: which side of a mark boundary a collapsed text selection
 * belongs to. The browser only knows one caret position per character offset,
 * so the side is kept in the model (`TextSelection.affinity`) while the native
 * caret stays where it is:
 *
 * - `undefined`: outside of any mark, typed text stays unmarked (the default)
 * - `'backward'`: inside the mark ending at the caret
 * - `'forward'`: inside the mark starting at the caret
 *
 * An affinity without a matching mark boundary has no effect.
 */

import { is_selection_collapsed } from './utils.js';
import type { CaretAffinity, Mark, NodeId, Selection, TextSelection } from './types.js';

/** The mark a collapsed text selection is inside of, taking its affinity into account. */
export function get_caret_mark(
	marks: Mark[],
	selection: Selection | null | undefined
): Mark | undefined {
	if (selection?.type !== 'text' || !is_selection_collapsed(selection)) return undefined;
	const { anchor_offset: offset, affinity } = selection;
	return marks.find(
		({ start_offset, end_offset }) =>
			(start_offset < offset && offset < end_offset) ||
			(affinity === 'backward' && end_offset === offset) ||
			(affinity === 'forward' && start_offset === offset)
	);
}

function with_affinity(
	{ type, path, anchor_offset, focus_offset }: TextSelection,
	affinity: CaretAffinity | undefined
): TextSelection {
	const selection: TextSelection = { type, path, anchor_offset, focus_offset };
	return affinity ? { ...selection, affinity } : selection;
}

/**
 * Keeps a caret that was inside the given mark inside of it when it now sits
 * at one of the mark's edges. Other selections are returned as they are.
 */
export function keep_caret_in_mark(
	selection: Selection,
	marks: Mark[],
	mark_id: NodeId | undefined
): Selection {
	if (!mark_id || selection.type !== 'text' || !is_selection_collapsed(selection)) return selection;
	const mark = marks.find(({ node_id }) => node_id === mark_id);
	if (mark?.end_offset === selection.anchor_offset) return with_affinity(selection, 'backward');
	if (mark?.start_offset === selection.anchor_offset) return with_affinity(selection, 'forward');
	return selection;
}

/** The caret positions sharing an offset, in reading order. */
function get_caret_stops(marks: Mark[], offset: number): Array<CaretAffinity | undefined> {
	const stops: Array<CaretAffinity | undefined> = [undefined];
	if (marks.some(({ end_offset }) => end_offset === offset)) stops.unshift('backward');
	if (marks.some(({ start_offset }) => start_offset === offset)) stops.push('forward');
	return stops;
}

/**
 * The selection one caret position further that shares the current offset, or
 * null when the caret has to leave the offset (or is not at a mark boundary).
 */
export function step_caret_affinity(
	selection: Selection | null,
	marks: Mark[],
	direction: 'backward' | 'forward'
): TextSelection | null {
	if (selection?.type !== 'text' || !is_selection_collapsed(selection)) return null;
	const stops = get_caret_stops(marks, selection.anchor_offset);
	// An affinity without a matching mark counts as outside
	const index = stops.indexOf(stops.includes(selection.affinity) ? selection.affinity : undefined);
	const next = index + (direction === 'forward' ? 1 : -1);
	return next in stops ? with_affinity(selection, stops[next]) : null;
}

/**
 * The side of a caret at a mark boundary that typed text belongs to, or null
 * away from boundaries and between two adjacent marks, where it is neither.
 */
export function get_caret_side(
	selection: Selection | null,
	marks: Mark[]
): 'backward' | 'forward' | null {
	if (selection?.type !== 'text' || !is_selection_collapsed(selection)) return null;
	const stops = get_caret_stops(marks, selection.anchor_offset);
	if (stops.length === 1) return null;
	if (selection.affinity && stops.includes(selection.affinity)) return selection.affinity;
	if (stops.length === 3) return null;
	return stops[0] === 'backward' ? 'forward' : 'backward';
}
