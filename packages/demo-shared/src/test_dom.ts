/**
 * Finds the elements of a rendered editor by path, for the browser tests of
 * the three bindings. No element carries its path, so the tests ask the
 * editor's DOM index, as commands do through `context.path_of` and
 * `context.element_at`.
 */

import { deserialize_path, dom_index_of, gap_of, path_of, serialize_path } from '@svedit/core';
import type { DocumentPath } from '@svedit/core';

type ElementType = 'node' | 'text' | 'property' | 'node_array';

const to_path = (path: DocumentPath | string): DocumentPath =>
	typeof path === 'string' ? deserialize_path(path) : path;

function index_of(scope: Element) {
	const canvas_el = scope.matches('.svedit-canvas')
		? scope
		: (scope.querySelector('.svedit-canvas') ?? scope.closest('.svedit-canvas'));
	const index = dom_index_of(canvas_el);
	if (!index) throw new Error('No editor is rendered in this element');
	return index;
}

/** The element of the given type at `path` in the editor rendered in (or around) `scope`. */
export function element_at(
	scope: Element,
	path: DocumentPath | string,
	type: ElementType
): HTMLElement | null {
	const index = index_of(scope);
	const at = to_path(path);
	if (type === 'node') return index.node_at(at) ?? placeholder_at(scope, at);
	if (type === 'node_array') return index.array_at(at);
	const el = index.property_at(at);
	return el?.dataset.type === type ? el : null;
}

// The placeholder of an empty node array stands at the path of its first slot
function placeholder_at(scope: Element, path: DocumentPath): HTMLElement | null {
	return path[path.length - 1] === 0 ? index_of(scope).placeholder_at(path.slice(0, -1)) : null;
}

/** The serialized path of a node, node array or property element. */
export function path_str_of(el: Element | null | undefined): string | undefined {
	const path = path_of(el);
	return path ? serialize_path(path) : undefined;
}

/** The `.node-gap` element at `offset` of the node array at `array_path`. */
export function gap_at(
	scope: Element,
	array_path: DocumentPath | string,
	offset: number
): HTMLElement | null {
	return index_of(scope).gap_at(to_path(array_path), offset);
}

/** The offset of the gap an element is or lies inside. */
export function gap_offset_of(el: Element | null | undefined): number | undefined {
	return gap_of(el)?.offset;
}

/** The serialized path of the node array of the gap an element is or lies inside. */
export function gap_array_of(el: Element | null | undefined): string | undefined {
	const gap = gap_of(el);
	return gap ? serialize_path(gap.path) : undefined;
}

/** The gap markers of the node array at `array_path`, in document order. */
export function markers_of(scope: Element, array_path: DocumentPath | string): HTMLElement[] {
	const array_el = index_of(scope).array_at(to_path(array_path));
	if (!array_el) return [];
	return [...array_el.querySelectorAll<HTMLElement>('.gap-marker')].filter(
		(marker) => marker.closest('[data-type="node_array"]') === array_el
	);
}

/** The gap marker at `offset` of the node array at `array_path`. */
export function marker_at(
	scope: Element,
	array_path: DocumentPath | string,
	offset: number
): HTMLElement | null {
	return markers_of(scope, array_path).find((marker) => gap_of(marker)?.offset === offset) ?? null;
}
