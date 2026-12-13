/**
 * Which node arrays offer their gaps, for arrays nested in each other.
 *
 * Two arrays that flow along the same axis can put a gap on the same line:
 * the gap after the last node of a nested column and the gap after the node
 * that holds that column. Two arrays flowing across each other never do. So
 * one array per axis is active, and where a gap could share its line with
 * another array's, only the active array shows it.
 *
 * @module
 */

import { gap_of } from './dom_index.js';
import { is_form_field_event } from './utils.js';
import type { GapPosition } from './dom_index.js';
import type { DocumentPath, Selection } from './types.js';

export type FlowAxis = 'row' | 'column';

/** The flow axis a node array's computed style declares with `--row`. */
export function flow_axis_of(style: CSSStyleDeclaration): FlowAxis {
	return style.getPropertyValue('--row').trim() === '1' ? 'row' : 'column';
}

/**
 * The paths of the node arrays a selection is in, outermost first. A node
 * selection's own array is the last one.
 */
export function selection_array_paths(selection: Selection | null): DocumentPath[] {
	if (!selection) return [];
	const path = selection.path;
	const paths: DocumentPath[] = [];
	for (let index = 1; index < path.length; index++) {
		if (typeof path[index] === 'number') paths.push(path.slice(0, index));
	}
	if (selection.type === 'node') paths.push(path);
	return paths;
}

/**
 * The active arrays among the arrays a selection is in (outermost first):
 * the innermost one, and the nearest enclosing one that flows the other
 * way, like a table's rows around a row's cells. An axis not known yet
 * (`axis_of` returns undefined before the array is rendered) leaves the
 * innermost array alone.
 */
export function active_arrays<T>(arrays: T[], axis_of: (array: T) => FlowAxis | undefined): T[] {
	const innermost = arrays[arrays.length - 1];
	if (innermost === undefined) return [];
	const axis = axis_of(innermost);
	for (let index = arrays.length - 2; axis !== undefined && index >= 0; index--) {
		const other = axis_of(arrays[index]);
		if (other !== undefined && other !== axis) return [innermost, arrays[index]];
	}
	return [innermost];
}

/**
 * The node arrays whose hidden gaps a press may be meant for. The press is
 * on empty space of the nearest node or node array around its target: the
 * array itself, or the node's own arrays. Empty for a press on text, a
 * custom property, a gap or a form field, a press outside the canvas,
 * another button and a press with a modifier key (shift-click extends the
 * selection).
 */
export function arrays_under_press(
	event: MouseEvent,
	canvas_el: HTMLElement | null | undefined
): HTMLElement[] {
	if (!canvas_el || event.button !== 0) return [];
	if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return [];
	if (is_form_field_event(event)) return [];
	const target = event.target;
	if (!(target instanceof Element) || !canvas_el.contains(target)) return [];
	if (target.closest('[data-type="text"], [data-type="property"], .node-gap, .gap-marker')) {
		return [];
	}
	const holder = target.closest<HTMLElement>('[data-type="node"], [data-type="node_array"]');
	if (!holder || !canvas_el.contains(holder)) return [];
	if (holder.dataset.type === 'node_array') return [holder];
	return [...holder.querySelectorAll<HTMLElement>('[data-type="node_array"]')].filter(
		(el) => el.parentElement?.closest('[data-type="node"]') === holder
	);
}

/** The gap of one of `arrays` whose hit area is topmost at a point of the viewport, if any. */
export function gap_at_point(arrays: Element[], x: number, y: number): GapPosition | null {
	const selectable = document.elementFromPoint(x, y)?.closest('.svedit-selectable');
	const array_el = selectable?.closest('[data-type="node_array"]');
	return array_el && arrays.includes(array_el) ? gap_of(selectable) : null;
}
