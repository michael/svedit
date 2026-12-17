import { describe, it, expect } from 'vitest';
import create_test_session from './create_test_session.js';
import { apply_ops } from '../lib/ops.js';
import {
	rebase_selection,
	rebase_path,
	map_offsets_through_splice,
	map_offsets_through_diff
} from '../lib/rebase.js';
import type {
	Document,
	DocumentOperation,
	DocumentPath,
	NodeSelection,
	Selection,
	TextSelection
} from '../lib/types.js';

function setup() {
	const session = create_test_session();
	return { schema: session.schema, doc: session.doc as Document };
}

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

function paragraph(id: string, content = '') {
	return { id, type: 'paragraph', content: text(content) };
}

function caret(path: DocumentPath, offset: number): TextSelection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

function text_range(path: DocumentPath, anchor: number, focus: number): TextSelection {
	return { type: 'text', path, anchor_offset: anchor, focus_offset: focus };
}

function node_range(path: DocumentPath, anchor: number, focus: number): NodeSelection {
	return { type: 'node', path, anchor_offset: anchor, focus_offset: focus };
}

/** Applies ops and rebases the selection across them */
function rebase(
	setup_result: ReturnType<typeof setup>,
	ops: DocumentOperation[],
	selection: Selection | null
) {
	const { schema, doc } = setup_result;
	const next = apply_ops(doc, ops);
	return { next, selection: rebase_selection(schema, doc, next, ops, selection) };
}

function body_set(doc: Document, nodes: string[]): DocumentOperation {
	return ['set', ['page_1', 'body'], { ...doc.nodes.page_1.body, nodes }];
}

// page_1.body is [story_1, story_1, list_1]: story_1 is a shared node
// rendered twice (occurrences 0 and 1).
const list_item_path = ['page_1', 'body', 2, 'list_items', 1, 'content'];

describe('rebase_selection: paths follow node ids', () => {
	it('keeps the caret on its block when a block is inserted above (root path)', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_new', 'Hello')],
			body_set(s.doc, ['p_new', 'story_1', 'story_1', 'list_1'])
		];
		const { selection } = rebase(s, ops, caret(list_item_path, 3));
		expect(selection).toEqual(caret(['page_1', 'body', 3, 'list_items', 1, 'content'], 3));
	});

	it('keeps the caret on its block when a block above is deleted', () => {
		const s = setup();
		const { selection } = rebase(
			s,
			[body_set(s.doc, ['story_1', 'list_1'])],
			caret(list_item_path, 3)
		);
		expect(selection).toEqual(caret(['page_1', 'body', 1, 'list_items', 1, 'content'], 3));
	});

	it('follows its block when the ancestor array is reordered', () => {
		const s = setup();
		const { selection } = rebase(
			s,
			[body_set(s.doc, ['list_1', 'story_1', 'story_1'])],
			caret(list_item_path, 3)
		);
		expect(selection).toEqual(caret(['page_1', 'body', 0, 'list_items', 1, 'content'], 3));
	});

	it('follows its item when the innermost array changes', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', { id: 'list_item_3', type: 'list_item', content: text('third') }],
			[
				'set',
				['list_1', 'list_items'],
				{ ...s.doc.nodes.list_1.list_items, nodes: ['list_item_3', 'list_item_1', 'list_item_2'] }
			]
		];
		const { selection } = rebase(s, ops, caret(list_item_path, 3));
		expect(selection).toEqual(caret(['page_1', 'body', 2, 'list_items', 2, 'content'], 3));
	});

	it('clears the selection when its owner is deleted', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			[
				'set',
				['list_1', 'list_items'],
				{ ...s.doc.nodes.list_1.list_items, nodes: ['list_item_1'] }
			],
			['delete', 'list_item_2']
		];
		expect(rebase(s, ops, caret(list_item_path, 3)).selection).toBe(null);
	});

	it('clears the selection when an ancestor is gone', () => {
		const s = setup();
		const ops: DocumentOperation[] = [body_set(s.doc, ['story_1', 'story_1'])];
		expect(rebase(s, ops, caret(list_item_path, 3)).selection).toBe(null);
	});

	it('keeps the selection when its owner is deleted and recreated', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['delete', 'list_item_2'],
			['create', { id: 'list_item_2', type: 'list_item', content: text('second list item') }]
		];
		expect(rebase(s, ops, caret(list_item_path, 3)).selection).toEqual(caret(list_item_path, 3));
	});

	it('maps shared nodes by occurrence, as the item keys do', () => {
		const s = setup();
		const occurrence_1 = caret(['page_1', 'body', 1, 'title'], 2);
		// A paragraph above: occurrence 1 moves to index 2
		let ops: DocumentOperation[] = [
			['create', paragraph('p_new')],
			body_set(s.doc, ['p_new', 'story_1', 'story_1', 'list_1'])
		];
		expect(rebase(s, ops, occurrence_1).selection).toEqual(
			caret(['page_1', 'body', 2, 'title'], 2)
		);
		// A third reference inserted between: occurrence 1 is now at index 1 still
		ops = [body_set(s.doc, ['story_1', 'story_1', 'story_1', 'list_1'])];
		expect(rebase(s, ops, occurrence_1).selection).toBe(occurrence_1);
		// One reference removed: occurrence 1 is gone, occurrence 0 stays
		ops = [body_set(s.doc, ['story_1', 'list_1'])];
		expect(rebase(s, ops, occurrence_1).selection).toBe(null);
		const occurrence_0 = caret(['page_1', 'body', 0, 'title'], 2);
		expect(rebase(s, ops, occurrence_0).selection).toBe(occurrence_0);
	});

	it('maps property selections by path', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_new')],
			body_set(s.doc, ['p_new', 'story_1', 'story_1', 'list_1'])
		];
		const selection: Selection = { type: 'property', path: ['page_1', 'body', 1, 'image'] };
		expect(rebase(s, ops, selection).selection).toEqual({
			type: 'property',
			path: ['page_1', 'body', 2, 'image']
		});
	});

	it('requires node properties to point to the same id', () => {
		const s = setup();
		s.schema.page.properties.featured = { type: 'node', node_types: ['list'] };
		s.doc = {
			...s.doc,
			nodes: { ...s.doc.nodes, page_1: { ...s.doc.nodes.page_1, featured: 'list_1' } }
		};
		const path = ['page_1', 'featured', 'list_items', 0, 'content'];
		// Another reference elsewhere leaves the path alone
		const unrelated: DocumentOperation[] = [body_set(s.doc, ['story_1', 'list_1'])];
		expect(rebase(s, unrelated, caret(path, 1)).selection).toEqual(caret(path, 1));
		// Re-pointing the property loses the selection
		const repoint: DocumentOperation[] = [
			[
				'create',
				{
					id: 'list_2',
					type: 'list',
					layout: 'square',
					list_items: { nodes: ['list_item_1'], marks: [], annotations: [] }
				}
			],
			['set', ['page_1', 'featured'], 'list_2']
		];
		expect(rebase(s, repoint, caret(path, 1)).selection).toBe(null);
	});

	it('rebases paths on their own', () => {
		const s = setup();
		const next = apply_ops(s.doc, [body_set(s.doc, ['list_1'])]);
		expect(rebase_path(s.schema, s.doc, next, list_item_path)).toEqual([
			'page_1',
			'body',
			0,
			'list_items',
			1,
			'content'
		]);
		expect(rebase_path(s.schema, s.doc, next, ['page_1', 'body', 0, 'title'])).toBe(null);
		expect(rebase_path(s.schema, s.doc, next, ['page_1', 'body', 9, 'title'])).toBe(null);
	});
});

describe('rebase_selection: identity', () => {
	it('returns the same object when nothing it depends on changed', () => {
		const s = setup();
		const selection = caret(list_item_path, 3);
		const ops: DocumentOperation[] = [['set', ['button_1', 'href'], 'https://example.com']];
		expect(rebase(s, ops, selection).selection).toBe(selection);
	});

	it('returns the same object when the owner changed elsewhere', () => {
		const s = setup();
		const selection = caret(['page_1', 'body', 0, 'title'], 3);
		const ops: DocumentOperation[] = [['set', ['story_1', 'image'], 'other.jpg']];
		expect(rebase(s, ops, selection).selection).toBe(selection);
	});

	it('returns the same object for a splice after the caret', () => {
		const s = setup();
		const selection = caret(['story_1', 'title'], 3);
		const ops: DocumentOperation[] = [['splice', ['story_1', 'title'], 5, 0, ' great']];
		expect(rebase(s, ops, selection).selection).toBe(selection);
	});

	it('keeps an original string index segment when the index did not move', () => {
		const s = setup();
		const selection = caret(['page_1', 'body', '2', 'list_items', '1', 'content'], 3);
		const ops: DocumentOperation[] = [['set', ['button_1', 'href'], 'x']];
		expect(rebase(s, ops, selection).selection).toBe(selection);
	});

	it('returns null for null', () => {
		const s = setup();
		expect(rebase(s, [['set', ['button_1', 'href'], 'x']], null).selection).toBe(null);
	});
});

describe('rebase_selection: node selections', () => {
	const body = ['page_1', 'body'];

	it('shifts a range when blocks are inserted before it', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			['create', paragraph('p_b')],
			body_set(s.doc, ['p_a', 'p_b', 'story_1', 'story_1', 'list_1'])
		];
		expect(rebase(s, ops, node_range(body, 2, 3)).selection).toEqual(node_range(body, 4, 5));
	});

	it('shrinks a range when one of its blocks is deleted', () => {
		const s = setup();
		const ops: DocumentOperation[] = [body_set(s.doc, ['story_1', 'list_1'])];
		// Covers story_1:1 and list_1; story_1:1 is gone
		expect(rebase(s, ops, node_range(body, 1, 3)).selection).toEqual(node_range(body, 1, 2));
	});

	it('keeps the direction of a backward range', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['p_a', 'story_1', 'story_1', 'list_1'])
		];
		expect(rebase(s, ops, node_range(body, 3, 1)).selection).toEqual(node_range(body, 4, 2));
	});

	it('absorbs a block inserted inside a range', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['story_1', 'story_1', 'p_a', 'list_1'])
		];
		expect(rebase(s, ops, node_range(body, 1, 3)).selection).toEqual(node_range(body, 1, 4));
	});

	it('collapses a range whose blocks are all gone to the gap where they were', () => {
		const s = setup();
		const ops: DocumentOperation[] = [body_set(s.doc, ['story_1', 'list_1'])];
		// Covers only story_1:1
		expect(rebase(s, ops, node_range(body, 1, 2)).selection).toEqual(node_range(body, 1, 1));
	});

	it('anchors a gap caret to the block after it', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['p_a', 'story_1', 'story_1', 'list_1'])
		];
		// Between story_1:1 and list_1: stays before list_1
		expect(rebase(s, ops, node_range(body, 2, 2)).selection).toEqual(node_range(body, 3, 3));
		// A block inserted right at the caret lands before it
		const at_caret: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['story_1', 'story_1', 'p_a', 'list_1'])
		];
		expect(rebase(s, at_caret, node_range(body, 2, 2)).selection).toEqual(node_range(body, 3, 3));
	});

	it('falls back to the block before a gap caret when the block after is gone', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['p_a', 'story_1', 'story_1'])
		];
		expect(rebase(s, ops, node_range(body, 2, 2)).selection).toEqual(node_range(body, 3, 3));
	});

	it('keeps a gap caret at the end after the last block on an append', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['create', paragraph('p_a')],
			body_set(s.doc, ['story_1', 'story_1', 'list_1', 'p_a'])
		];
		expect(rebase(s, ops, node_range(body, 3, 3)).selection).toEqual(node_range(body, 3, 3));
	});

	it('follows an inner array through its owner path', () => {
		const s = setup();
		const ops: DocumentOperation[] = [body_set(s.doc, ['list_1', 'story_1', 'story_1'])];
		const selection = node_range(['page_1', 'body', 2, 'list_items'], 0, 2);
		expect(rebase(s, ops, selection).selection).toEqual(
			node_range(['page_1', 'body', 0, 'list_items'], 0, 2)
		);
	});
});

describe('rebase_selection: text offsets', () => {
	const title = ['story_1', 'title']; // 'First story'

	it('transforms offsets across splices before, at and after the caret', () => {
		const s = setup();
		const before: DocumentOperation[] = [['splice', title, 0, 0, 'The ']];
		expect(rebase(s, before, caret(title, 5)).selection).toEqual(caret(title, 9));
		// A foreign insert at the caret lands after it
		const at: DocumentOperation[] = [['splice', title, 5, 0, '!!']];
		expect(rebase(s, at, caret(title, 5)).selection).toEqual(caret(title, 5));
		const after: DocumentOperation[] = [['splice', title, 6, 5, 'tale']];
		expect(rebase(s, after, caret(title, 5)).selection).toEqual(caret(title, 5));
	});

	it('takes a foreign insert at a range start into the range', () => {
		// Each boundary keeps the caret tie-break: text inserted at it lands after it
		const s = setup();
		const ops: DocumentOperation[] = [['splice', title, 6, 0, 'big ']];
		expect(rebase(s, ops, text_range(title, 6, 11)).selection).toEqual(text_range(title, 6, 15));
	});

	it('leaves a foreign insert at a range end outside the range', () => {
		const s = setup();
		const ops: DocumentOperation[] = [['splice', title, 11, 0, '!']];
		expect(rebase(s, ops, text_range(title, 6, 11)).selection).toEqual(text_range(title, 6, 11));
	});

	it('collapses offsets inside a deleted span to its start', () => {
		const s = setup();
		const ops: DocumentOperation[] = [['splice', title, 2, 6, '']];
		expect(rebase(s, ops, text_range(title, 4, 10)).selection).toEqual(text_range(title, 2, 4));
	});

	it('applies several splices in order', () => {
		const s = setup();
		const ops: DocumentOperation[] = [
			['splice', title, 0, 0, 'A '],
			['splice', title, 0, 2, ''],
			['splice', title, 0, 5, 'Last']
		];
		// 'First story' -> 'Last story', caret after 'story'
		expect(rebase(s, ops, caret(title, 11)).selection).toEqual(caret(title, 10));
	});

	it('maps a whole-value set by its common prefix and suffix', () => {
		const s = setup();
		const set_title = (content: string): DocumentOperation[] => [['set', title, text(content)]];
		// Changed prefix: the caret in the unchanged suffix shifts
		expect(rebase(s, set_title('My first story'), caret(title, 8)).selection).toEqual(
			caret(title, 11)
		);
		// Changed suffix: the caret in the unchanged prefix stays
		expect(rebase(s, set_title('First stories'), caret(title, 3)).selection).toEqual(
			caret(title, 3)
		);
		// Inside the changed span: collapses to its start
		expect(rebase(s, set_title('First glory'), caret(title, 7)).selection).toEqual(caret(title, 6));
	});

	it('clamps offsets into a shorter text', () => {
		const s = setup();
		const ops: DocumentOperation[] = [['set', title, text('Hi')]];
		expect(rebase(s, ops, caret(title, 11)).selection).toEqual(caret(title, 2));
	});

	it('maps a caret in the recreated owner by a diff', () => {
		const s = setup();
		const path = ['list_item_2', 'content']; // 'second list item'
		const ops: DocumentOperation[] = [
			['delete', 'list_item_2'],
			['create', { id: 'list_item_2', type: 'list_item', content: text('the second list item') }]
		];
		expect(rebase(s, ops, caret(path, 6)).selection).toEqual(caret(path, 10));
	});
});

describe('text offset mapping on complex text', () => {
	it('counts graphemes, not code units', () => {
		// 'a👋🏽b', caret after b (3 graphemes)
		const result = map_offsets_through_splice('a👋🏽b', 0, 0, '🇩🇪', [3, 1]);
		expect(result.content).toBe('🇩🇪a👋🏽b');
		expect(result.offsets).toEqual([4, 2]);
	});

	it('keeps the caret after a cluster a combining mark merges into', () => {
		// 'cafe' + U+0301 at the end: 'e' and the accent become one grapheme
		const result = map_offsets_through_splice('cafe', 4, 0, '́', [4, 2]);
		expect(result.content).toBe('café');
		expect(result.offsets).toEqual([4, 2]);
	});

	it('does not drift after a Thai vowel sign merges with its consonant', () => {
		// Two consonants; U+0E31 inserted after the first merges into its cluster
		const before = 'กข';
		const result = map_offsets_through_splice(before, 1, 0, 'ั', [2, 1]);
		// Arithmetic would add one grapheme; the merged text has the same count
		expect(result.offsets).toEqual([2, 1]);
	});

	it('does not drift after half of a flag joins its other half', () => {
		const de = '🇩🇪';
		const d = '\u{1F1E9}';
		const e = '\u{1F1EA}';
		// 'x' + regional indicator D, caret at the end, then E is inserted after D
		const result = map_offsets_through_splice(`x${d}`, 2, 0, e, [2]);
		expect(result.content).toBe(`x${de}`);
		expect(result.offsets).toEqual([2]);
	});

	it('diffs whole values by grapheme', () => {
		// 'Hi 👋🏽 there' -> 'Hi 👋🏽👋🏽 there', caret after 'there' (11 graphemes)
		expect(map_offsets_through_diff('Hi 👋🏽 there', 'Hi 👋🏽👋🏽 there', [10, 2])).toEqual([11, 2]);
		// A skin tone change replaces one grapheme; the caret after it stays after it
		expect(map_offsets_through_diff('a👋🏽b', 'a👋🏿b', [2, 3])).toEqual([2, 3]);
	});

	it('rebases a selection on complex text', () => {
		const s = setup();
		const title = ['story_1', 'title'];
		const doc = apply_ops(s.doc, [['set', title, text('👋🏽 Hello')]]);
		const ops: DocumentOperation[] = [['splice', title, 0, 0, '🇩🇪 ']];
		const next = apply_ops(doc, ops);
		expect(rebase_selection(s.schema, doc, next, ops, caret(title, 7))).toEqual(caret(title, 9));
	});
});
