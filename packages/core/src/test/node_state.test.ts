import { describe, it, expect } from 'vitest';
import { caret_side, selection_holds } from '../lib/index.js';
import type { Selection } from '../lib/index.js';

const text = (path: Selection['path'], offset = 0): Selection => ({
	type: 'text',
	path,
	anchor_offset: offset,
	focus_offset: offset
});
const node = (path: Selection['path'], anchor_offset: number, focus_offset = anchor_offset) =>
	({ type: 'node', path, anchor_offset, focus_offset }) as Selection;

describe('selection_holds', () => {
	it('holds a selection at any depth below the node', () => {
		const selection = text(['page_1', 'body', 2, 'buttons', 0, 'content']);
		expect(selection_holds(selection, ['page_1'])).toBe(true);
		expect(selection_holds(selection, ['page_1', 'body', 2])).toBe(true);
		expect(selection_holds(selection, ['page_1', 'body', 2, 'buttons', 0])).toBe(true);
		expect(selection_holds(selection, ['page_1', 'body', 1])).toBe(false);
		expect(selection_holds(selection, ['page_1', 'body', 2, 'buttons', 1])).toBe(false);
	});

	it('holds property selections and node selections in an inner array', () => {
		const property: Selection = { type: 'property', path: ['page_1', 'body', 3, 'image'] };
		expect(selection_holds(property, ['page_1', 'body', 3])).toBe(true);
		expect(selection_holds(node(['page_1', 'body', 3, 'buttons'], 1), ['page_1', 'body', 3])).toBe(
			true
		);
	});

	it('does not hold a node selection that selects the node itself', () => {
		const selection = node(['page_1', 'body'], 1, 3);
		expect(selection_holds(selection, ['page_1', 'body', 1])).toBe(false);
		expect(selection_holds(selection, ['page_1', 'body', 2])).toBe(false);
		expect(selection_holds(selection, ['page_1'])).toBe(true);
		expect(selection_holds(null, ['page_1'])).toBe(false);
	});
});

describe('caret_side', () => {
	it('marks the nodes on either side of a node caret, and only those', () => {
		const selection = node(['page_1', 'body'], 2);
		expect(caret_side(selection, ['page_1', 'body', 0])).toBe(null);
		expect(caret_side(selection, ['page_1', 'body', 1])).toBe('after');
		expect(caret_side(selection, ['page_1', 'body', 2])).toBe('before');
		expect(caret_side(selection, ['page_1', 'body', 3])).toBe(null);
	});

	it('ignores other arrays, expanded node selections and text carets', () => {
		const selection = node(['page_1', 'body'], 2);
		expect(caret_side(selection, ['page_1', 'body', 0, 'buttons', 1])).toBe(null);
		expect(caret_side(node(['page_1', 'body'], 1, 2), ['page_1', 'body', 0])).toBe(null);
		expect(caret_side(node(['page_1', 'body'], 1, 2), ['page_1', 'body', 2])).toBe(null);
		expect(caret_side(text(['page_1', 'body', 1, 'content']), ['page_1', 'body', 1])).toBe(null);
		expect(caret_side(node(['page_1', 'body'], 0), ['page_1', 'body', 0])).toBe('before');
	});
});
