/**
 * Caret affinity: which side of a mark boundary a caret belongs to. The
 * browser only knows one caret position per offset, so the side is kept in
 * the model (`TextSelection.affinity`). Without a matching mark boundary at
 * the caret, an affinity has no effect.
 */

import { is_selection_collapsed } from './utils.js';
import type { CaretAffinity, Mark, Selection, TextSelection } from './types.js';

/** The mark a caret is inside of, taking its affinity into account. */
export function get_caret_mark(marks: Mark[], selection: Selection | null): Mark | undefined {
	if (selection?.type !== 'text' || !is_selection_collapsed(selection)) return undefined;
	const { anchor_offset: offset, affinity } = selection;
	return marks.find(
		({ start_offset, end_offset }) =>
			(start_offset < offset && offset < end_offset) ||
			(affinity === 'backward' && end_offset === offset) ||
			(affinity === 'forward' && start_offset === offset)
	);
}

/** The caret positions sharing an offset, in reading order. `undefined` is outside of any mark. */
export function get_caret_stops(
	marks: Mark[],
	{ anchor_offset: offset, affinity }: TextSelection
): { stops: Array<CaretAffinity | undefined>; index: number } {
	const stops: Array<CaretAffinity | undefined> = [undefined];
	if (marks.some(({ end_offset }) => end_offset === offset)) stops.unshift('backward');
	if (marks.some(({ start_offset }) => start_offset === offset)) stops.push('forward');
	const index = stops.indexOf(affinity);
	return { stops, index: index === -1 ? stops.indexOf(undefined) : index };
}
