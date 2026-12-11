import { describe, it, expect, vi } from 'vitest';
import Session from '../lib/Session.js';
import type Transaction from '../lib/Transaction.js';
import {
	define_document_schema,
	get_default_construction_error,
	is_node_type_insertable
} from '../lib/doc_utils.js';
import {
	break_text_node,
	insert_default_node,
	insert_node_of_type,
	can_insert_nodes
} from '../lib/transforms.js';
import type { DocumentNode, Selection } from '../lib/types.js';

// Inserters are optional: without one, a node is built from schema defaults.
// The schema mixes constructible types (paragraph, quote, card, gallery) with
// one that defaults can't build (event: a datetime without a default).
const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['paragraph', 'quote', 'card', 'gallery', 'event'],
				default_node_type: 'paragraph'
			},
			sidebar: {
				type: 'node_array',
				node_types: ['paragraph', 'card']
			},
			cards: {
				type: 'node_array',
				node_types: ['card'],
				default_node_type: 'card'
			},
			chips: {
				type: 'node_array',
				node_types: ['paragraph'],
				default_node_type: 'paragraph',
				max_items: 2
			}
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			content: { type: 'text', allow_newlines: true }
		}
	},
	quote: {
		kind: 'text',
		properties: {
			content: { type: 'text', allow_newlines: true }
		}
	},
	card: {
		kind: 'block',
		properties: {
			layout: { type: 'string', values: ['wide', 'narrow'], default: 'wide' },
			title: { type: 'text', allow_newlines: false }
		}
	},
	gallery: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['card'], default_node_type: 'card' }
		}
	},
	event: {
		kind: 'block',
		properties: {
			starts_at: { type: 'datetime' }
		}
	},
	strong: {
		kind: 'mark',
		properties: {}
	}
});

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

let counter = 0;

function create_session(inserters: Record<string, unknown> = {}) {
	return new Session(
		schema,
		{
			document_id: 'page_1',
			nodes: {
				page_1: {
					id: 'page_1',
					type: 'page',
					body: { nodes: ['paragraph_1'], marks: [], annotations: [] },
					sidebar: { nodes: [], marks: [], annotations: [] },
					cards: { nodes: [], marks: [], annotations: [] },
					chips: { nodes: ['chip_1', 'chip_2'], marks: [], annotations: [] }
				},
				paragraph_1: { id: 'paragraph_1', type: 'paragraph', content: text('Hello world') },
				chip_1: { id: 'chip_1', type: 'paragraph', content: text('one') },
				chip_2: { id: 'chip_2', type: 'paragraph', content: text('two') }
			}
		},
		{ generate_id: () => `generated_${++counter}`, inserters }
	);
}

function node_caret(path: (string | number)[], offset: number): Selection {
	return { type: 'node', path, anchor_offset: offset, focus_offset: offset };
}

function text_caret(path: (string | number)[], offset: number): Selection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

/** Asserts that a refused insert left the transaction as it was. */
function expect_untouched(tr: Transaction, selection: Selection, doc_before: unknown) {
	expect(tr.ops).toEqual([]);
	expect(tr.selection).toEqual(selection);
	expect(tr.doc).toEqual(doc_before);
}

describe('insertability helpers', () => {
	it('reports why defaults cannot build a node, or null when they can', () => {
		expect(get_default_construction_error(schema, 'paragraph')).toBeNull();
		expect(get_default_construction_error(schema, 'card')).toBeNull();
		expect(get_default_construction_error(schema, 'gallery')).toBeNull();
		expect(get_default_construction_error(schema, 'event')).toMatch(/starts_at/);
		expect(get_default_construction_error(schema, 'strong')).toMatch(/mark/);
		expect(get_default_construction_error(schema, 'missing')).toMatch(/unknown node type/);
	});

	it('treats a custom inserter as insertable even when defaults cannot build the node', () => {
		expect(is_node_type_insertable(schema, {}, 'event')).toBe(false);
		expect(is_node_type_insertable(schema, { inserters: { event: () => {} } }, 'event')).toBe(true);
		expect(is_node_type_insertable(schema, {}, 'paragraph')).toBe(true);
		expect(is_node_type_insertable(schema, undefined, 'card')).toBe(true);
	});
});

describe('insert_node_of_type without a custom inserter', () => {
	it('inserts a text node and puts the text caret at its start', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 1));
		expect(insert_node_of_type(tr, 'quote')).toBe(true);
		session.apply(tr);
		const body = session.get(['page_1', 'body']).nodes;
		expect(body).toHaveLength(2);
		expect(session.get(body[1])).toMatchObject({ type: 'quote', content: text('') });
		expect(session.selection).toEqual(text_caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('gives a text node the content it is passed', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 0));
		expect(insert_node_of_type(tr, 'paragraph', text('Given'))).toBe(true);
		expect(tr.get(['page_1', 'body', 0, 'content']).content).toBe('Given');
		expect(tr.selection).toEqual(text_caret(['page_1', 'body', 0, 'content'], 0));
	});

	it('inserts a block from defaults and leaves it selected', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 1));
		expect(insert_node_of_type(tr, 'card')).toBe(true);
		const card = tr.get(['page_1', 'body', 1]);
		expect(card).toMatchObject({ type: 'card', layout: 'wide', title: text('') });
		expect(tr.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 2
		});
	});

	it('builds a container with an empty node array', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 0));
		expect(insert_node_of_type(tr, 'gallery')).toBe(true);
		expect(tr.get(['page_1', 'body', 0, 'items']).nodes).toEqual([]);
	});

	it('replaces the selected node, as cycling an empty node to another type does', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection({ type: 'node', path: ['page_1', 'body'], anchor_offset: 0, focus_offset: 1 });
		expect(insert_node_of_type(tr, 'card')).toBe(true);
		session.apply(tr);
		const body = session.get(['page_1', 'body']).nodes;
		expect(body).toHaveLength(1);
		expect(session.get(body[0]).type).toBe('card');
		expect(session.get('paragraph_1')).toBeUndefined();
	});

	it('throws a clear error before any change when defaults cannot build the node', () => {
		const session = create_session();
		const tr = session.tr;
		const selection = node_caret(['page_1', 'body'], 1);
		tr.set_selection(selection);
		const doc_before = structuredClone(tr.doc);
		expect(() => insert_node_of_type(tr, 'event')).toThrow("config.inserters['event']");
		expect_untouched(tr, selection, doc_before);
	});

	it('returns false before any change at a text caret', () => {
		const session = create_session();
		const tr = session.tr;
		const selection = text_caret(['page_1', 'body', 0, 'content'], 2);
		tr.set_selection(selection);
		const doc_before = structuredClone(tr.doc);
		expect(insert_node_of_type(tr, 'paragraph')).toBe(false);
		expect_untouched(tr, selection, doc_before);
	});

	it('returns false when the array does not allow the type', () => {
		const session = create_session();
		const tr = session.tr;
		const selection = node_caret(['page_1', 'cards'], 0);
		tr.set_selection(selection);
		const doc_before = structuredClone(tr.doc);
		expect(insert_node_of_type(tr, 'paragraph')).toBe(false);
		expect_untouched(tr, selection, doc_before);
	});

	it('returns false rather than drop content passed for a non-text node', () => {
		const session = create_session();
		const tr = session.tr;
		const selection = node_caret(['page_1', 'body'], 0);
		tr.set_selection(selection);
		const doc_before = structuredClone(tr.doc);
		expect(insert_node_of_type(tr, 'card', text('lost'))).toBe(false);
		expect_untouched(tr, selection, doc_before);
	});
});

describe('insert_node_of_type with a custom inserter', () => {
	it('lets the custom inserter win', () => {
		const inserter = vi.fn((tr: Transaction, content?: unknown) => {
			const node: DocumentNode = {
				id: 'custom_card',
				type: 'card',
				layout: 'narrow'
			};
			tr.create(node);
			tr.insert_nodes([node.id]);
			expect(content).toBeUndefined();
		});
		const session = create_session({ card: inserter });
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 0));
		expect(insert_node_of_type(tr, 'card')).toBe(true);
		expect(inserter).toHaveBeenCalledOnce();
		expect(tr.get(['page_1', 'body', 0])).toMatchObject({ id: 'custom_card', layout: 'narrow' });
	});

	it('passes content through and reports a refusal the inserter returns', () => {
		const session = create_session({ quote: () => false });
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'body'], 0));
		expect(insert_node_of_type(tr, 'quote', text('x'))).toBe(false);
	});
});

describe('insert_default_node', () => {
	it('inserts the default type from schema defaults', () => {
		const session = create_session();
		const tr = session.tr;
		tr.set_selection(node_caret(['page_1', 'cards'], 0));
		expect(insert_default_node(tr)).toBe(true);
		expect(tr.get(['page_1', 'cards', 0]).type).toBe('card');
	});

	it('returns false without throwing when the array has no default type', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_session();
		const tr = session.tr;
		const selection = node_caret(['page_1', 'sidebar'], 0);
		tr.set_selection(selection);
		const doc_before = structuredClone(tr.doc);
		expect(insert_default_node(tr)).toBe(false);
		expect_untouched(tr, selection, doc_before);
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
	});
});

describe('break_text_node without a custom inserter', () => {
	it('splits into a node built from defaults', () => {
		const session = create_session();
		session.selection = text_caret(['page_1', 'body', 0, 'content'], 5);
		const tr = session.tr;
		expect(break_text_node(tr)).toBe(true);
		session.apply(tr);
		expect(session.get(['page_1', 'body', 0, 'content']).content).toBe('Hello');
		expect(session.get(['page_1', 'body', 1, 'content']).content).toBe(' world');
		expect(session.selection).toEqual(text_caret(['page_1', 'body', 1, 'content'], 0));
	});
});

describe('a full array (max_items)', () => {
	function full_chips_tr(inserters: Record<string, unknown> = {}) {
		const session = create_session(inserters);
		const tr = session.tr;
		const selection = node_caret(['page_1', 'chips'], 2);
		tr.set_selection(selection);
		return { tr, selection, doc_before: structuredClone(tr.doc) };
	}

	it('has no room for another node', () => {
		const { tr } = full_chips_tr();
		expect(can_insert_nodes(tr)).toBe(false);
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'chips'],
			anchor_offset: 0,
			focus_offset: 1
		});
		expect(can_insert_nodes(tr)).toBe(true);
	});

	it('refuses the generic insert and leaves selection and document unchanged', () => {
		const { tr, selection, doc_before } = full_chips_tr();
		expect(insert_node_of_type(tr, 'paragraph')).toBe(false);
		expect_untouched(tr, selection, doc_before);
		expect(insert_default_node(tr)).toBe(false);
		expect_untouched(tr, selection, doc_before);
	});

	it('does not call a custom inserter', () => {
		const inserter = vi.fn();
		const { tr, selection, doc_before } = full_chips_tr({ paragraph: inserter });
		expect(insert_node_of_type(tr, 'paragraph')).toBe(false);
		expect(inserter).not.toHaveBeenCalled();
		expect_untouched(tr, selection, doc_before);
	});
});
