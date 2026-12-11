import { describe, it, expect, vi, afterEach } from 'vitest';
import create_test_session from './create_test_session.js';
import { apply_ops_from_outside, check_op, define_document_schema } from '../lib/doc_utils.js';
import type { Document, DocumentOperation, DocumentSchema } from '../lib/types.js';

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

function nodes(ids: string[]) {
	return { nodes: ids, marks: [], annotations: [] };
}

afterEach(() => {
	vi.restoreAllMocks();
});

describe('ops from outside the session are checked before they apply', () => {
	// Each op is rejected before anything applies, and the input document is
	// left as it was
	const rejected: [string, DocumentOperation[], string][] = [
		['an unknown op type', [['move', 'button_1', 'story_1']], 'Unknown operation type: move'],
		['an op that is not an array', ['set' as unknown as DocumentOperation], 'Invalid operation'],
		['a set without a [node_id, property] path', [['set', 'button_1', 'x']], 'Malformed set'],
		['a create without a node', [['create']], 'Malformed create'],
		['a create of a node without a valid id', [['create', { type: 'button' }]], 'Malformed create'],
		['a set with extra elements', [['set', ['button_1', 'href'], 'x', 'y']], 'Malformed set'],
		['a set of a node id', [['set', ['button_1', 'id'], 'button_9']], 'a node id cannot change'],
		[
			'a set of a property the schema does not define',
			[['set', ['button_1', 'not_in_schema'], 'x']],
			'not_in_schema is not a property of button'
		],
		[
			'a set on a missing node',
			[['set', ['button_9', 'href'], 'x']],
			'node button_9 does not exist'
		],
		[
			'a create of an existing id',
			[['create', { id: 'list_1', type: 'button', content: text('x'), href: '' }]],
			'a node with this id already exists'
		],
		['a delete of the document node', [['delete', 'page_1']], 'it is the document node'],
		['a delete of a missing node', [['delete', 'button_9']], 'it does not exist'],
		[
			'a splice with a negative start',
			[['splice', ['story_1', 'title'], -1, 0, 'x']],
			'out of bounds or malformed'
		],
		[
			'a splice with a fractional count',
			[['splice', ['story_1', 'title'], 0, 0.5, 'x']],
			'out of bounds or malformed'
		],
		[
			'a splice past the end of the text',
			[['splice', ['story_1', 'title'], 10, 5, '']],
			'out of bounds or malformed'
		],
		[
			'a splice of a property that is not text',
			[['splice', ['story_1', 'layout'], 0, 0, 'x']],
			'not a text property'
		],
		[
			'a splice with malformed prior ranges',
			[['splice', ['story_1', 'title'], 0, 0, 'x', { marks: [] }]],
			'prior ranges must have marks and annotations'
		],
		[
			'a valid op followed by a rejected one',
			[
				['set', ['button_1', 'href'], 'https://example.com'],
				['set', ['button_1', 'id'], 'button_9']
			],
			'a node id cannot change'
		]
	];

	for (const [name, ops, message] of rejected) {
		it(`rejects ${name}`, () => {
			const session = create_test_session();
			const doc = session.doc;
			const before = structuredClone(doc);
			expect(() => apply_ops_from_outside(session.schema, doc, ops)).toThrow(message);
			expect(doc).toEqual(before);
			expect(session.doc).toBe(doc);
		});
	}

	it('checks each op against the ops before it', () => {
		const session = create_test_session();
		const button = { id: 'button_2', type: 'button', content: text('Two'), href: '' };
		// Deleting and recreating an id is fine; creating it twice is not
		expect(() => check_op(session.schema, session.doc, ['create', button])).not.toThrow();
		expect(() =>
			apply_ops_from_outside(session.schema, session.doc, [
				['create', button],
				['create', button]
			])
		).toThrow('a node with this id already exists');
		const { doc } = apply_ops_from_outside(session.schema, session.doc, [
			['delete', 'button_1'],
			['create', { ...session.doc.nodes.button_1, href: 'https://example.com' }]
		]);
		expect(doc.nodes.button_1.href).toBe('https://example.com');
	});

	it('applies the ops of a transaction from another session and reaches the same document', () => {
		const local = create_test_session();
		const remote = create_test_session();
		const tr = remote.tr;
		tr.create({ id: 'paragraph_9', type: 'paragraph', content: text('Remote') });
		tr.set(['page_1', 'body'], nodes(['paragraph_9', 'story_1', 'story_1']));
		tr.splice(['story_1', 'title'], 0, 5, 'Last');
		remote.apply(tr);
		// The set dropped list_1, which the transaction deleted along with its items
		expect(tr.ops.filter((op) => op[0] === 'delete').map((op) => op[1])).toContain('list_1');

		const { doc, affected } = apply_ops_from_outside(local.schema, local.doc, tr.ops);
		expect(doc).toEqual(remote.doc);
		expect(affected.created_node_ids).toEqual(['paragraph_9']);
		expect(affected.modified_node_ids).toEqual(['page_1', 'story_1']);
		expect(affected.deleted_node_ids).toEqual(expect.arrayContaining(['list_1']));
		// The input document is untouched
		expect(local.doc.nodes.list_1).toBeDefined();
	});

	it('rejects a result with a dangling reference or a disallowed node type', () => {
		const session = create_test_session();
		const doc = session.doc;
		expect(() =>
			apply_ops_from_outside(session.schema, doc, [
				['set', ['page_1', 'body'], nodes(['story_1', 'story_1', 'list_1', 'paragraph_9'])]
			])
		).toThrow('references missing node paragraph_9');
		expect(() =>
			apply_ops_from_outside(session.schema, doc, [
				['set', ['page_1', 'body'], nodes(['story_1', 'story_1', 'list_1', 'button_1'])]
			])
		).toThrow('of type button');
		// A deleted node that is still referenced is caught through its referrers
		expect(() => apply_ops_from_outside(session.schema, doc, [['delete', 'list_item_2']])).toThrow(
			'references missing node list_item_2'
		);
	});

	it('rejects ops that leave a node unreferenced without deleting it', () => {
		const session = create_test_session();
		const doc = session.doc;
		expect(() =>
			apply_ops_from_outside(session.schema, doc, [
				['set', ['page_1', 'body'], nodes(['story_1', 'story_1'])]
			])
		).toThrow('leave node list_1 unreferenced');
		// Deleting the block still orphans its items
		expect(() =>
			apply_ops_from_outside(session.schema, doc, [
				['set', ['page_1', 'body'], nodes(['story_1', 'story_1'])],
				['delete', 'list_1']
			])
		).toThrow('leave nodes list_item_1, list_item_2 unreferenced');
		// Deleting the whole subtree is fine
		const { doc: next } = apply_ops_from_outside(session.schema, doc, [
			['set', ['page_1', 'body'], nodes(['story_1', 'story_1'])],
			['delete', 'list_1'],
			['delete', 'list_item_1'],
			['delete', 'list_item_2']
		]);
		expect(next.nodes.list_1).toBeUndefined();
		// A node still referenced elsewhere (a shared node) is not orphaned
		expect(() =>
			apply_ops_from_outside(session.schema, doc, [
				['set', ['page_1', 'body'], nodes(['story_1', 'list_1'])]
			])
		).not.toThrow();
	});

	describe('attachment payload nodes', () => {
		function annotated_session() {
			const session = create_test_session();
			const schema = session.schema as DocumentSchema;
			schema.link = { kind: 'annotation', properties: { href: { type: 'string' } } };
			(schema.story.properties.title as { annotation_types?: string[] }).annotation_types = [
				'link'
			];
			const tr = session.tr;
			tr.create({ id: 'link_1', type: 'link', href: 'https://example.com' });
			tr.set(['story_1', 'title'], {
				content: 'First story',
				marks: [],
				annotations: [{ start_offset: 0, end_offset: 5, node_id: 'link_1' }]
			});
			session.apply(tr);
			return { session, schema };
		}

		it('accepts the ops of a transaction that clears an annotated text through set', () => {
			const { session, schema } = annotated_session();
			const base = session.doc;
			// A set does not cascade attachment payloads, so link_1 stays behind
			// unreferenced on the sender, and a peer must accept the same ops
			const tr = session.tr;
			tr.set(['story_1', 'title'], text('Plain'));
			const ops = [...tr.ops];
			session.apply(tr);
			expect(session.doc.nodes.link_1).toBeDefined();
			const { doc: next } = apply_ops_from_outside(schema, base, ops);
			expect(next.nodes.story_1.title).toEqual(text('Plain'));
			expect(next.nodes.link_1).toEqual(session.doc.nodes.link_1);
		});

		it('accepts a splice that collapses an annotation, with or without deleting its node', () => {
			const { session, schema } = annotated_session();
			const { doc: kept } = apply_ops_from_outside(schema, session.doc, [
				['splice', ['story_1', 'title'], 0, 5, '']
			]);
			expect(kept.nodes.link_1).toBeDefined();
			const { doc: dropped } = apply_ops_from_outside(schema, session.doc, [
				['splice', ['story_1', 'title'], 0, 5, ''],
				['delete', 'link_1']
			]);
			expect(dropped.nodes.link_1).toBeUndefined();
		});

		it('rejects deleting a payload node that is still referenced', () => {
			const { session, schema } = annotated_session();
			expect(() => apply_ops_from_outside(schema, session.doc, [['delete', 'link_1']])).toThrow(
				'references missing node link_1'
			);
		});
	});

	describe('reference cycles', () => {
		const schema = define_document_schema({
			page: {
				kind: 'document',
				properties: { body: { type: 'node_array', node_types: ['box'] } }
			},
			box: {
				kind: 'block',
				properties: { children: { type: 'node_array', node_types: ['box'] } }
			}
		}) as DocumentSchema;
		const box = (id: string, children: string[]) => ({
			id,
			type: 'box',
			children: nodes(children)
		});
		const doc: Document = {
			document_id: 'page_1',
			nodes: {
				page_1: { id: 'page_1', type: 'page', body: nodes(['box_a']) },
				box_a: box('box_a', ['box_b']),
				box_b: box('box_b', [])
			}
		};

		it('rejects a cycle introduced by a set', () => {
			const before = structuredClone(doc);
			expect(() =>
				apply_ops_from_outside(schema, doc, [['set', ['box_b', 'children'], nodes(['box_a'])]])
			).toThrow('Operations create a reference cycle: box_b -> box_a -> box_b');
			expect(doc).toEqual(before);
		});

		it('rejects a created node that contains itself', () => {
			expect(() =>
				apply_ops_from_outside(schema, doc, [
					['create', box('box_c', ['box_c'])],
					['set', ['box_b', 'children'], nodes(['box_c'])]
				])
			).toThrow('reference cycle: box_c -> box_c');
		});

		it('accepts a node shared in two places', () => {
			expect(() =>
				apply_ops_from_outside(schema, doc, [
					['set', ['page_1', 'body'], nodes(['box_a', 'box_b'])]
				])
			).not.toThrow();
		});

		it('is not checked for transactions (documented limit)', () => {
			// A per-transaction walk would cost O(subtree) on every structural
			// edit; host code writing a cycle through tr.set is not caught
			const session = create_test_session();
			session.schema = schema;
			session.doc = doc;
			const tr = session.tr;
			tr.set(['box_b', 'children'], nodes(['box_a']));
			expect(() => session.apply(tr)).not.toThrow();
		});
	});
});

describe('validation cost of ops from outside the session', () => {
	const schema = define_document_schema({
		page: {
			kind: 'document',
			properties: {
				title: { type: 'text', allow_newlines: false },
				body: { type: 'node_array', node_types: ['box'] }
			}
		},
		box: {
			kind: 'block',
			properties: { children: { type: 'node_array', node_types: ['box'] } }
		}
	}) as DocumentSchema;
	const box = (id: string, children: string[]) => ({ id, type: 'box', children: nodes(children) });

	// A page holding box_0, which holds 50 more boxes. Reads of the nested
	// boxes are counted: they are unrelated to an edit of the page title.
	function counted_doc() {
		let reads = 0;
		const inner_ids = Array.from({ length: 50 }, (_, index) => `box_${index + 1}`);
		const doc_nodes: Document['nodes'] = {
			page_1: { id: 'page_1', type: 'page', title: text('Title'), body: nodes(['box_0']) },
			box_0: box('box_0', inner_ids)
		};
		for (const id of inner_ids) {
			doc_nodes[id] = new Proxy(box(id, []), {
				get(target, key, receiver) {
					reads++;
					return Reflect.get(target, key, receiver);
				}
			});
		}
		return { doc: { document_id: 'page_1', nodes: doc_nodes } as Document, reads: () => reads };
	}

	it('reads no unrelated node for a splice or a text set on the root page', () => {
		const { doc, reads } = counted_doc();
		const { doc: spliced } = apply_ops_from_outside(schema, doc, [
			['splice', ['page_1', 'title'], 5, 0, '!']
		]);
		expect(spliced.nodes.page_1.title.content).toBe('Title!');
		apply_ops_from_outside(schema, doc, [['set', ['page_1', 'title'], text('New')]]);
		expect(reads()).toBe(0);
	});

	it('still catches a cycle and an orphan behind a structural change', () => {
		const { doc } = counted_doc();
		expect(() =>
			apply_ops_from_outside(schema, doc, [['set', ['box_1', 'children'], nodes(['box_0'])]])
		).toThrow('reference cycle');
		expect(() =>
			apply_ops_from_outside(schema, doc, [['set', ['box_0', 'children'], nodes(['box_1'])]])
		).toThrow('unreferenced');
		// Reordering keeps every child referenced
		expect(() =>
			apply_ops_from_outside(schema, doc, [['set', ['page_1', 'body'], nodes(['box_0', 'box_0'])]])
		).not.toThrow();
	});
});

describe('undo and redo of history entries that no longer apply', () => {
	it('drops an undo entry whose splice no longer fits the text, instead of wedging undo', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_test_session();
		const title_path = ['story_1', 'title'];
		session.selection = { type: 'text', path: title_path, anchor_offset: 11, focus_offset: 11 };
		const tr = session.tr;
		tr.splice(title_path, 11, 0, 'a');
		tr.set_selection({ type: 'text', path: title_path, anchor_offset: 12, focus_offset: 12 });
		session.apply(tr);
		// The document changes outside the history
		const doc = structuredClone(session.doc);
		doc.nodes.story_1.title = text('Hi');
		session.doc = doc;
		session.selection = null;

		const changes: unknown[] = [];
		session.on_change((change) => changes.push(change));
		const current = session.doc;
		expect(() => session.undo()).not.toThrow();
		expect(session.doc).toBe(current);
		expect(session.doc.nodes.story_1.title.content).toBe('Hi');
		expect(session.can_undo).toBe(false);
		expect(session.history).toEqual([]);
		expect(changes).toEqual([]);
		expect(warn).toHaveBeenCalled();
		// Undo stays usable for new edits
		const next = session.tr;
		next.set(['button_1', 'href'], 'https://example.com');
		session.apply(next);
		session.undo();
		expect(session.doc.nodes.button_1.href).toBe('https://github.com/michael/svedit');
	});

	it('drops the entry and every older one, and keeps the redo entries', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_test_session();
		const first = session.tr;
		first.splice(['story_1', 'title'], 11, 0, '!');
		session.apply(first);
		const second = session.tr;
		second.set(['button_1', 'href'], 'https://example.com');
		session.apply(second);
		const third = session.tr;
		third.set(['list_1', 'layout'], 'disc');
		session.apply(third);
		session.undo();
		expect(session.history_index).toBe(1);

		// Only the first entry is broken; undo walks back to it and drops it
		const doc = structuredClone(session.doc);
		doc.nodes.story_1.title = text('Hi');
		session.doc = doc;
		expect(session.undo()).toBe(session);
		expect(session.doc.nodes.button_1.href).toBe('https://github.com/michael/svedit');
		expect(session.undo()).toBeUndefined();
		expect(session.history).toHaveLength(2);
		expect(session.history_index).toBe(-1);
		expect(session.doc.nodes.story_1.title.content).toBe('Hi');
		// The redo entries still apply
		session.redo();
		session.redo();
		expect(session.doc.nodes.button_1.href).toBe('https://example.com');
		expect(session.doc.nodes.list_1.layout).toBe('disc');
		expect(session.can_redo).toBe(false);
	});

	it('drops a redo entry that no longer applies and every later one', () => {
		vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_test_session();
		const first = session.tr;
		first.set(['button_1', 'href'], 'https://example.com');
		session.apply(first);
		const second = session.tr;
		second.set(['list_1', 'layout'], 'disc');
		session.apply(second);
		session.undo();
		session.undo();

		const doc = structuredClone(session.doc);
		delete doc.nodes.button_1;
		doc.nodes.story_1.buttons = nodes([]);
		session.doc = doc;
		expect(() => session.redo()).not.toThrow();
		// No node without id or type was written for the missing button
		expect(session.doc.nodes.button_1).toBeUndefined();
		expect(session.history).toEqual([]);
		expect(session.can_redo).toBe(false);
	});

	it('drops an inverse that would leave a dangling reference', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_test_session();
		const tr = session.tr;
		tr.create({ id: 'button_2', type: 'button', content: text('Two'), href: '' });
		tr.set(['story_1', 'buttons'], nodes(['button_1', 'button_2']));
		session.apply(tr);
		// button_1 goes away outside the history
		const doc = structuredClone(session.doc);
		delete doc.nodes.button_1;
		doc.nodes.story_1.buttons = nodes(['button_2']);
		session.doc = doc;

		const current = session.doc;
		expect(() => session.undo()).not.toThrow();
		expect(session.doc).toBe(current);
		expect(session.doc.nodes.story_1.buttons.nodes).toEqual(['button_2']);
		expect(session.can_undo).toBe(false);
		expect(String(warn.mock.calls[0][1])).toContain('references missing node button_1');
	});

	it('clears a stored selection that no longer fits, and still undoes the ops', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const session = create_test_session();
		const description_path = ['story_1', 'description'];
		const caret = { type: 'text', path: description_path, anchor_offset: 20, focus_offset: 20 };
		session.selection = caret as never;
		const tr = session.tr;
		tr.set(['story_1', 'layout'], 'stacked');
		session.apply(tr);
		// The description gets shorter outside the history
		const doc = structuredClone(session.doc);
		doc.nodes.story_1.description = text('Short');
		session.doc = doc;
		session.selection = null;

		expect(() => session.undo()).not.toThrow();
		expect(session.doc.nodes.story_1.layout).toBe('image-left');
		expect(session.selection).toBe(null);
		expect(session.history_index).toBe(-1);
		expect(warn).toHaveBeenCalled();
		// Redo restores its own stored selection, which also no longer fits
		session.redo();
		expect(session.doc.nodes.story_1.layout).toBe('stacked');
		expect(session.selection).toBe(null);
	});

	it('restores stored selections as before when the entry still applies', () => {
		const warn = vi.spyOn(console, 'warn');
		const session = create_test_session();
		const title_path = ['story_1', 'title'];
		const before = { type: 'text', path: title_path, anchor_offset: 5, focus_offset: 5 } as const;
		session.selection = before;
		const tr = session.tr;
		tr.splice(title_path, 5, 0, '!');
		tr.set_selection({ type: 'text', path: title_path, anchor_offset: 6, focus_offset: 6 });
		session.apply(tr);
		const after = session.selection;
		session.undo();
		expect(session.selection).toBe(before);
		session.redo();
		expect(session.selection).toBe(after);
		expect(warn).not.toHaveBeenCalled();
	});
});
