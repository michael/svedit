import { describe, it, expect } from 'vitest';
import {
	get_anchor_pins,
	get_selection_pins,
	node_selection_marks,
	selected_keys,
	selection_endpoint_keys,
	should_position_gap
} from '../lib/nesting.js';

describe('should_position_gap', () => {
	const near = (before: boolean, after: boolean) => (side: 'before' | 'after') =>
		side === 'before' ? before : after;
	const edge = (first: boolean, last: boolean) => () => ({ first, last });

	it('wants both nodes near for a gap between two', () => {
		expect(should_position_gap('mid', near(true, true), edge(false, false))).toBe(true);
		expect(should_position_gap('mid', near(true, false), edge(true, true))).toBe(false);
		expect(should_position_gap('mid', near(false, true), edge(true, true))).toBe(false);
	});

	it('wants an edge gap to have its node near and at the edge of the array', () => {
		expect(should_position_gap('first', near(false, true), edge(true, false))).toBe(true);
		expect(should_position_gap('first', near(false, true), edge(false, true))).toBe(false);
		expect(should_position_gap('first', near(true, false), edge(true, true))).toBe(false);
		expect(should_position_gap('last', near(true, false), edge(false, true))).toBe(true);
		expect(should_position_gap('last', near(true, false), edge(true, false))).toBe(false);
		expect(should_position_gap('last', near(true, false), () => undefined)).toBe(false);
	});

	it('asks an empty array for its placeholder alone', () => {
		const asked: string[] = [];
		const is_near = (side: 'before' | 'after') => (asked.push(side), true);
		expect(should_position_gap('empty', is_near, () => (asked.push('edge'), undefined))).toBe(true);
		expect(asked).toEqual(['after']);
	});
});

describe('selected_keys', () => {
	const keys = ['a', 'b', 'c', 'd', 'e'];

	it('gives the keys between the two offsets, in document order', () => {
		expect(selected_keys({ anchor_offset: 1, focus_offset: 4 }, keys)).toEqual(['b', 'c', 'd']);
		expect(selected_keys({ anchor_offset: 4, focus_offset: 1 }, keys)).toEqual(['b', 'c', 'd']);
		expect(selected_keys({ anchor_offset: 0, focus_offset: 5 }, keys)).toEqual(keys);
	});

	it('gives none for a node caret and without a selection', () => {
		expect(selected_keys({ anchor_offset: 2, focus_offset: 2 }, keys)).toEqual([]);
		expect(selected_keys(null, keys)).toEqual([]);
	});

	it('stops at the end of the array', () => {
		expect(selected_keys({ anchor_offset: 3, focus_offset: 9 }, keys)).toEqual(['d', 'e']);
	});
});

describe('selection_endpoint_keys', () => {
	const keys = ['a', 'b', 'c'];

	it('names each endpoint by the item after its gap', () => {
		expect(selection_endpoint_keys({ anchor_offset: 0, focus_offset: 2 }, keys, '')).toEqual([
			'a',
			'c'
		]);
		expect(selection_endpoint_keys({ anchor_offset: 2, focus_offset: 0 }, keys, '')).toEqual([
			'c',
			'a'
		]);
	});

	it('names the gap after the last item, and that of an empty array, by the end key', () => {
		expect(selection_endpoint_keys({ anchor_offset: 1, focus_offset: 3 }, keys, '')).toEqual([
			'b',
			''
		]);
		expect(selection_endpoint_keys({ anchor_offset: 0, focus_offset: 0 }, [], '')).toEqual(['']);
	});

	it('names the gap of a node caret once, and nothing without a selection', () => {
		expect(selection_endpoint_keys({ anchor_offset: 1, focus_offset: 1 }, keys, '')).toEqual(['b']);
		expect(selection_endpoint_keys(null, keys, '')).toEqual([]);
	});
});

describe('get_selection_pins and get_anchor_pins', () => {
	const source = {
		get: () => ({ nodes: ['a', 'b', 'c', 'd', 'e', 'f'] }),
		shares_nodes: false
	} as never;
	const selection = { type: 'node', path: ['page', 'body'], anchor_offset: 1, focus_offset: 5 };

	it('lists every selected item, the ends apart', () => {
		expect([...get_selection_pins(selection as never, source)]).toEqual([
			['a', 'pinned'],
			['b', 'selected_end'],
			['c', 'selected'],
			['d', 'selected'],
			['e', 'selected_end'],
			['f', 'pinned']
		]);
	});

	it('leaves the items between the ends out of the anchor pins', () => {
		expect([...get_anchor_pins(selection as never, source)]).toEqual([
			['a', 'pinned'],
			['b', 'selected_end'],
			['e', 'selected_end'],
			['f', 'pinned']
		]);
	});
});

describe('node_selection_marks', () => {
	const source = {
		get: (path: unknown[]) => (path.length === 2 ? { nodes: ['a', 'b', 'c'] } : { id: 'page' }),
		shares_nodes: false
	} as never;

	it('gives the selected items, the endpoint gaps and their array', () => {
		const marks = node_selection_marks(
			{ type: 'node', path: ['page', 'body'], anchor_offset: 1, focus_offset: 3 } as never,
			source,
			''
		);
		expect(marks.array_id).toBe('page__body');
		expect([...marks.selected]).toEqual(['b', 'c']);
		expect(marks.endpoints).toEqual(['b', '']);
	});

	it('marks nothing for a text selection, no selection, and one that does not resolve', () => {
		const text = { type: 'text', path: ['page', 'body', 0, 'content'] } as never;
		for (const selection of [text, null]) {
			const marks = node_selection_marks(selection, source, '');
			expect([marks.array_id, marks.selected.size, marks.endpoints]).toEqual([null, 0, []]);
		}
		const broken = {
			get: () => {
				throw new Error('gone');
			},
			shares_nodes: false
		} as never;
		const node = { type: 'node', path: ['page', 'body'], anchor_offset: 0, focus_offset: 1 };
		expect(node_selection_marks(node as never, broken, '').array_id).toBe(null);
	});
});
