import { describe, it, expect } from 'vitest';
import Session from '../lib/Session.js';
import type Transaction from '../lib/Transaction.js';
import {
	define_document_schema,
	get_default_construction_error,
	is_node_type_insertable
} from '../lib/doc_utils.js';
import {
	break_text_node,
	join_text_node,
	insert_default_node,
	insert_node_of_type
} from '../lib/transforms.js';
import { BreakTextNodeCommand, InsertDefaultNodeCommand } from '../lib/Command.js';
import { copy_selection, paste } from '../lib/clipboard.js';
import type { DocumentNode, Selection } from '../lib/types.js';

// A page with a chips array that holds `min_items` to `max_items` chips, and
// a body of groups whose own chips array holds `group_min_items` to two chips.
function create_schema(min_items: number, max_items: number, group_min_items = 0) {
	return define_document_schema({
		page: {
			kind: 'document',
			properties: {
				chips: {
					type: 'node_array',
					node_types: ['chip'],
					default_node_type: 'chip',
					min_items,
					max_items
				},
				body: {
					type: 'node_array',
					node_types: ['group', 'chip'],
					default_node_type: 'chip'
				}
			}
		},
		group: {
			kind: 'block',
			properties: {
				chips: {
					type: 'node_array',
					node_types: ['chip'],
					default_node_type: 'chip',
					min_items: group_min_items,
					max_items: 2
				}
			}
		},
		chip: {
			kind: 'text',
			properties: {
				content: { type: 'text', allow_newlines: false }
			}
		}
	});
}

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

let counter = 0;

function create_session(
	chips: string[],
	min_items = 1,
	max_items = 3,
	{ groups = {} as Record<string, string[]>, group_min_items = 0 } = {}
) {
	const nodes: Record<string, DocumentNode> = {
		page_1: {
			id: 'page_1',
			type: 'page',
			chips: { nodes: chips, marks: [], annotations: [] },
			body: { nodes: Object.keys(groups), marks: [], annotations: [] }
		}
	};
	for (const id of chips) nodes[id] = { id, type: 'chip', content: text(id) };
	for (const [group_id, group_chips] of Object.entries(groups)) {
		nodes[group_id] = {
			id: group_id,
			type: 'group',
			chips: { nodes: group_chips, marks: [], annotations: [] }
		};
		for (const id of group_chips) nodes[id] = { id, type: 'chip', content: text(id) };
	}
	return new Session(
		create_schema(min_items, max_items, group_min_items),
		{ document_id: 'page_1', nodes },
		{
			inserters: {
				chip(tr: Transaction, content?: unknown) {
					const node: DocumentNode = {
						id: `chip_new_${++counter}`,
						type: 'chip',
						content: content ?? text('')
					};
					tr.create(node);
					tr.insert_nodes([node.id]);
				}
			}
		}
	);
}

type TestSession = ReturnType<typeof create_session>;

function chips_of(session: TestSession) {
	return session.get(['page_1', 'chips']).nodes;
}

function node_caret(path: (string | number)[], offset: number): Selection {
	return { type: 'node', path, anchor_offset: offset, focus_offset: offset };
}

function text_caret(path: (string | number)[], offset: number): Selection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

// Copies the nodes in [start, end) of the page's chips array as a clipboard payload
function copy_chips(session: TestSession, start: number, end: number): DataTransfer {
	const selection = session.selection;
	session.selection = {
		type: 'node',
		path: ['page_1', 'chips'],
		anchor_offset: start,
		focus_offset: end
	};
	const clipboard = new DataTransfer();
	copy_selection(session, clipboard);
	session.selection = selection;
	return clipboard;
}

describe('node array cardinality', () => {
	it('refuses to delete below min_items', () => {
		const session = create_session(['chip_a']);
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
		tr.delete_selection();
		expect(tr.ops).toHaveLength(0);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a']);
	});

	it('refuses to delete the node before a caret below min_items', () => {
		const session = create_session(['chip_a']);
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'chips'], 1));
		tr.delete_selection('backward');
		expect(tr.ops).toHaveLength(0);
		expect(tr.selection).toEqual(node_caret(['page_1', 'chips'], 1));
	});

	it('refuses to insert above max_items', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 3,
			focus_offset: 3
		});
		tr.create({ id: 'chip_d', type: 'chip', content: text('d') });
		tr.insert_nodes(['chip_d']);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a', 'chip_b', 'chip_c']);
	});

	it('judges a replace on its net result, so the only node of a min_items array can be swapped', () => {
		const session = create_session(['chip_a']);
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
		tr.create({ id: 'chip_x', type: 'chip', content: text('x') });
		tr.insert_nodes(['chip_x']);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_x']);
	});

	it('replaces the only node of a required slot (min_items 1, max_items 1)', () => {
		const session = create_session(['chip_a'], 1, 1);
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
		tr.create({ id: 'chip_x', type: 'chip', content: text('x') });
		expect(tr.insert_nodes(['chip_x'])).toBe(tr);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_x']);
		expect(session.get('chip_a')).toBeUndefined();
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
	});

	it('refuses a replace whose net result exceeds max_items', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
		tr.create({ id: 'chip_x', type: 'chip', content: text('x') });
		tr.create({ id: 'chip_y', type: 'chip', content: text('y') });
		tr.insert_nodes(['chip_x', 'chip_y']);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a', 'chip_b', 'chip_c']);
	});

	it('returns false from insert_nodes in a full array and leaves the transaction untouched', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		const selection = node_caret(['page_1', 'chips'], 1);
		tr.set_selection(selection);
		tr.create({ id: 'chip_d', type: 'chip', content: text('d') });
		const ops = tr.ops.length;
		expect(tr.insert_nodes(['chip_d'])).toBe(false);
		expect(tr.ops).toHaveLength(ops);
		expect(tr.selection).toBe(selection);
		// The caller's node is not cascade-deleted: what to do with it is the caller's call
		expect(tr.get('chip_d')).toBeDefined();
	});

	it('does not split a text node when its array is full', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		tr.set_selection({
			type: 'text',
			path: ['page_1', 'chips', 0, 'content'],
			anchor_offset: 3,
			focus_offset: 3
		});
		expect(break_text_node(tr)).toBe(false);
		expect(tr.ops).toHaveLength(0);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a', 'chip_b', 'chip_c']);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip_a');
	});

	it('does not split a text node with a selected range when its array is full', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		tr.set_selection({
			type: 'text',
			path: ['page_1', 'chips', 0, 'content'],
			anchor_offset: 1,
			focus_offset: 3
		});
		expect(break_text_node(tr)).toBe(false);
		expect(tr.ops).toHaveLength(0);
	});

	it('does not join text nodes when the array is at its minimum', () => {
		const session = create_session(['chip_a', 'chip_b'], 2, 3);
		const tr = session.tr;
		tr.set_selection({
			type: 'text',
			path: ['page_1', 'chips', 1, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		});
		expect(join_text_node(tr)).toBe(false);
		expect(tr.ops).toHaveLength(0);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a', 'chip_b']);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip_a');
		expect(session.get(['page_1', 'chips', 1, 'content']).content).toBe('chip_b');
	});

	it('does not join on Backspace at the start of a text node at the minimum, so no text is duplicated', () => {
		const session = create_session(['chip_a', 'chip_b'], 2, 3);
		const tr = session.tr;
		const selection = text_caret(['page_1', 'chips', 1, 'content'], 0);
		tr.set_selection(selection);
		tr.delete_selection('backward');
		expect(tr.ops).toHaveLength(0);
		expect(tr.selection).toEqual(selection);
		session.apply(tr);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip_a');
		expect(session.get(['page_1', 'chips', 1, 'content']).content).toBe('chip_b');
	});

	it('keeps the caret in place on Forward Delete at the end of a text node at the minimum', () => {
		const session = create_session(['chip_a', 'chip_b'], 2, 3);
		const tr = session.tr;
		const selection = text_caret(['page_1', 'chips', 0, 'content'], 6);
		tr.set_selection(selection);
		tr.delete_selection('forward');
		expect(tr.ops).toHaveLength(0);
		expect(tr.selection).toEqual(selection);
	});

	it('joins on Forward Delete while the array stays above its minimum', () => {
		const session = create_session(['chip_a', 'chip_b']);
		const tr = session.tr;
		tr.set_selection(text_caret(['page_1', 'chips', 0, 'content'], 6));
		tr.delete_selection('forward');
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a']);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip_achip_b');
		expect(session.selection).toEqual(text_caret(['page_1', 'chips', 0, 'content'], 6));
	});

	it('joins text nodes while the array stays above its minimum', () => {
		const session = create_session(['chip_a', 'chip_b']);
		const tr = session.tr;
		tr.set_selection({
			type: 'text',
			path: ['page_1', 'chips', 1, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		});
		expect(join_text_node(tr)).toBe(true);
		session.apply(tr);
		expect(chips_of(session)).toEqual(['chip_a']);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip_achip_b');
	});

	it('splits a text node while there is room', () => {
		const session = create_session(['chip_a']);
		const tr = session.tr;
		tr.set_selection({
			type: 'text',
			path: ['page_1', 'chips', 0, 'content'],
			anchor_offset: 4,
			focus_offset: 4
		});
		expect(break_text_node(tr)).toBe(true);
		session.apply(tr);
		expect(chips_of(session)).toHaveLength(2);
		expect(session.get(['page_1', 'chips', 0, 'content']).content).toBe('chip');
		expect(session.get(['page_1', 'chips', 1, 'content']).content).toBe('_a');
	});

	it('refuses insert_default_node in a full array before the inserter runs', () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const tr = session.tr;
		const selection = node_caret(['page_1', 'chips'], 3);
		tr.set_selection(selection);
		expect(insert_default_node(tr)).toBe(false);
		expect(tr.ops).toHaveLength(0);
		expect(tr.selection).toBe(selection);
	});

	it('disables BreakTextNodeCommand in a full array', () => {
		const full = create_session(['chip_a', 'chip_b', 'chip_c']);
		full.selection = text_caret(['page_1', 'chips', 0, 'content'], 2);
		expect(new BreakTextNodeCommand({ session: full, editable: true }).is_enabled()).toBe(false);

		const roomy = create_session(['chip_a', 'chip_b']);
		roomy.selection = text_caret(['page_1', 'chips', 0, 'content'], 2);
		expect(new BreakTextNodeCommand({ session: roomy, editable: true }).is_enabled()).toBe(true);
	});

	it('disables InsertDefaultNodeCommand at a caret in a full array', () => {
		const full = create_session(['chip_a', 'chip_b', 'chip_c']);
		full.selection = node_caret(['page_1', 'chips'], 3);
		const command = new InsertDefaultNodeCommand({ session: full, editable: true });
		expect(command.is_enabled()).toBe(false);

		const roomy = create_session(['chip_a', 'chip_b']);
		roomy.selection = node_caret(['page_1', 'chips'], 2);
		expect(new InsertDefaultNodeCommand({ session: roomy, editable: true }).is_enabled()).toBe(
			true
		);
	});

	it('falls back to the next ancestor insert caret when a node paste does not fit', async () => {
		const session = create_session(['chip_a'], 1, 3, {
			groups: { group_1: ['chip_g1', 'chip_g2'] }
		});
		const clipboard = copy_chips(session, 0, 1);
		session.selection = node_caret(['page_1', 'body', 0, 'chips'], 1);
		await paste(session, clipboard, ['page_1']);
		expect(session.get(['page_1', 'body', 0, 'chips']).nodes).toEqual(['chip_g1', 'chip_g2']);
		const body = session.get(['page_1', 'body']).nodes;
		expect(body).toHaveLength(2);
		expect(body[0]).toBe('group_1');
		expect(session.get(['page_1', 'body', 1, 'content']).content).toBe('chip_a');
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 2
		});
	});

	it('refuses a node paste that would drop below min_items instead of falling back', async () => {
		const session = create_session(['chip_a'], 1, 3, {
			groups: { group_1: ['chip_g1', 'chip_g2'] },
			group_min_items: 2
		});
		const clipboard = copy_chips(session, 0, 1);
		const selection: Selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'chips'],
			anchor_offset: 0,
			focus_offset: 2
		};
		session.selection = selection;
		const doc = session.doc;
		const history = session.history;
		await paste(session, clipboard, ['page_1']);
		expect(session.doc).toBe(doc);
		expect(session.history).toBe(history);
		expect(session.selection).toEqual(selection);
		expect(session.get(['page_1', 'body']).nodes).toEqual(['group_1']);
	});

	it('refuses a node paste with no fitting ancestor without a history entry', async () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const clipboard = copy_chips(session, 0, 1);
		const selection = node_caret(['page_1', 'chips'], 3);
		session.selection = selection;
		const doc = session.doc;
		const history = session.history;
		await paste(session, clipboard, ['page_1']);
		expect(session.doc).toBe(doc);
		expect(session.history).toBe(history);
		expect(session.selection).toEqual(selection);
	});

	it('pastes a replace that keeps the array within its limits', async () => {
		const session = create_session(['chip_a', 'chip_b', 'chip_c']);
		const clipboard = copy_chips(session, 0, 1);
		session.selection = {
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 1,
			focus_offset: 2
		};
		await paste(session, clipboard, ['page_1']);
		const chips = chips_of(session);
		expect(chips).toHaveLength(3);
		expect(chips[0]).toBe('chip_a');
		expect(chips[2]).toBe('chip_c');
		expect(session.get(['page_1', 'chips', 1, 'content']).content).toBe('chip_a');
	});

	it('refuses a node paste whose nested node arrays break their limits', async () => {
		// group_1 was loaded with three chips, one more than group.chips allows
		const session = create_session(['chip_a'], 1, 3, {
			groups: { group_1: ['chip_g1', 'chip_g2', 'chip_g3'] }
		});
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: 1
		};
		const clipboard = new DataTransfer();
		copy_selection(session, clipboard);
		session.selection = node_caret(['page_1', 'body'], 1);
		const doc = session.doc;
		await paste(session, clipboard, ['page_1']);
		expect(session.doc).toBe(doc);
		expect(session.get(['page_1', 'body']).nodes).toEqual(['group_1']);
	});

	it('pastes a node whose nested node arrays keep their limits', async () => {
		const session = create_session(['chip_a'], 1, 3, {
			groups: { group_1: ['chip_g1', 'chip_g2'] }
		});
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: 1
		};
		const clipboard = new DataTransfer();
		copy_selection(session, clipboard);
		session.selection = node_caret(['page_1', 'body'], 1);
		await paste(session, clipboard, ['page_1']);
		expect(session.get(['page_1', 'body']).nodes).toHaveLength(2);
		expect(session.get(['page_1', 'body', 1, 'chips']).nodes).toHaveLength(2);
	});

	it('needs an inserter for a type with a required node array', () => {
		const session = create_session(['chip_a']);
		(session.schema.group.properties.chips as { min_items?: number }).min_items = 1;
		expect(get_default_construction_error(session.schema, 'group')).toMatch(/min_items/);
		expect(is_node_type_insertable(session.schema, session.config, 'group')).toBe(false);
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 0));
		expect(() => insert_node_of_type(tr, 'group')).toThrow(/config.inserters\['group'\]/);
		expect(tr.ops).toHaveLength(0);
	});

	// Documents are not validated at load, so an array can start out of range
	describe('an array loaded out of range', () => {
		function select_chips(tr: Transaction, start: number, end: number) {
			tr.set_selection({
				type: 'node',
				path: ['page_1', 'chips'],
				anchor_offset: start,
				focus_offset: end
			});
		}

		it('can be filled one node at a time below min_items', () => {
			const session = create_session([], 2, 3);
			const tr = session.tr;
			select_chips(tr, 0, 0);
			tr.create({ id: 'chip_a', type: 'chip', content: text('a') });
			expect(tr.insert_nodes(['chip_a'])).not.toBe(false);
			session.apply(tr);
			expect(chips_of(session)).toEqual(['chip_a']);
		});

		it('still refuses to delete further below min_items', () => {
			const session = create_session(['chip_a'], 2, 3);
			const tr = session.tr;
			select_chips(tr, 0, 1);
			tr.delete_selection();
			expect(tr.ops).toHaveLength(0);
		});

		it('can be emptied one node at a time above max_items', () => {
			const session = create_session(['chip_a', 'chip_b', 'chip_c', 'chip_d', 'chip_e'], 1, 3);
			const tr = session.tr;
			select_chips(tr, 4, 5);
			tr.delete_selection();
			session.apply(tr);
			expect(chips_of(session)).toEqual(['chip_a', 'chip_b', 'chip_c', 'chip_d']);
		});

		it('still refuses to insert further above max_items', () => {
			const session = create_session(['chip_a', 'chip_b', 'chip_c', 'chip_d', 'chip_e'], 1, 3);
			const tr = session.tr;
			select_chips(tr, 5, 5);
			tr.create({ id: 'chip_f', type: 'chip', content: text('f') });
			expect(tr.insert_nodes(['chip_f'])).toBe(false);
		});

		it('enables BreakTextNodeCommand below min_items', () => {
			const session = create_session(['chip_a'], 2, 3);
			session.selection = text_caret(['page_1', 'chips', 0, 'content'], 1);
			expect(new BreakTextNodeCommand({ session, editable: true }).is_enabled()).toBe(true);
		});
	});
});
