import { describe, it, expect, vi } from 'vitest';
import create_test_session from './create_test_session.js';
import Session from '../lib/Session.js';
import { define_document_schema } from '../lib/doc_utils.js';
import type { DocumentChange, DocumentOperation, Selection } from '../lib/types.js';

// session.ingest applies ops that come from outside the session (a peer, an
// agent, a sync layer). Selections here use root paths, as the DOM produces
// them, wherever a foreign change to an ancestor array matters.

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

function nodes(...ids: string[]) {
	return { nodes: ids, marks: [], annotations: [] };
}

const title_path = ['story_1', 'title'];
// list_item_1 as the DOM addresses it: the list is the third body entry
const item_path = ['page_1', 'body', 2, 'list_items', 0, 'content'];

function caret(path: Array<string | number>, offset: number): Selection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

function content(session: Session<any>, path: Array<string | number>): string {
	return session.get(path).content;
}

function record(session: Session<any>): DocumentChange[] {
	const changes: DocumentChange[] = [];
	session.on_change((change) => changes.push(change));
	return changes;
}

function set_text(session: Session<any>, path: [string, string], value: string, batch = false) {
	const tr = session.tr;
	tr.set(path, text(value));
	session.apply(tr, { batch });
}

function type_text(session: Session<any>, value: string) {
	const tr = session.tr;
	tr.insert_text(value);
	session.apply(tr, { batch: true });
}

const paragraph = (id: string, value = '') => ({ id, type: 'paragraph', content: text(value) });

/** Ops a peer sends to insert a paragraph into the body at `index`. */
function insert_paragraph(session: Session<any>, id: string, index: number): DocumentOperation[] {
	const body = [...session.get(['page_1', 'body']).nodes];
	body.splice(index, 0, id);
	return [
		['create', paragraph(id, 'Remote')],
		['set', ['page_1', 'body'], nodes(...body)]
	];
}

describe('session.ingest', () => {
	it('applies the ops as one change with origin external and no history entry', () => {
		const session = create_test_session();
		const changes = record(session);
		const version = session.version;
		const notified: string[][] = [];
		session.subscribe((keys) => notified.push([...keys]));

		session.ingest([['set', ['button_1', 'content'], text('External')]]);

		expect(content(session, ['button_1', 'content'])).toBe('External');
		expect(session.version).toBeGreaterThan(version);
		expect(notified.length).toBe(1);
		expect(notified[0]).toContain('node:button_1');
		expect(notified[0]).not.toContain('node:story_1');
		expect(changes.length).toBe(1);
		expect(changes[0].origin).toBe('external');
		expect(changes[0].ops).toEqual([['set', ['button_1', 'content'], text('External')]]);
		expect(changes[0].inverse_ops).toEqual([]);
		expect(session.history.length).toBe(0);
		expect(session.can_undo).toBe(false);
	});

	it('does nothing for an empty op list', () => {
		const session = create_test_session();
		const changes = record(session);
		const doc = session.doc;
		let notifications = 0;
		session.subscribe(() => (notifications += 1));

		session.ingest([]);

		expect(session.doc).toBe(doc);
		expect(notifications).toBe(0);
		expect(changes.length).toBe(0);
	});

	it('reports a custom origin', () => {
		const session = create_test_session();
		const changes = record(session);

		session.ingest([['set', ['button_1', 'content'], text('Restored')]], { origin: 'peer' });

		expect(changes[0].origin).toBe('peer');
	});

	it('rejects the origins of local changes and empty origins', () => {
		const session = create_test_session();
		const changes = record(session);
		const doc = session.doc;
		const op: DocumentOperation = ['set', ['button_1', 'content'], text('Fake')];

		for (const origin of ['transaction', 'undo', 'redo', '']) {
			expect(() => session.ingest([op], { origin })).toThrow('origin');
		}
		expect(() => session.ingest([op], { origin: 42 as any })).toThrow('origin');
		expect(session.doc).toBe(doc);
		expect(changes.length).toBe(0);
	});

	it('rejects an invalid result and leaves doc, selection, history and version untouched', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 3);
		set_text(session, ['button_1', 'content'], 'Local');
		const changes = record(session);
		const { doc, selection, history, history_index, version } = session;
		let notifications = 0;
		session.subscribe(() => (notifications += 1));

		expect(() =>
			session.ingest([['set', ['story_1', 'buttons'], nodes('no_such_node')]])
		).toThrow();
		expect(() =>
			session.ingest([['set', ['page_1', 'body'], nodes('story_1', 'list_1', 'button_1')]])
		).toThrow();

		expect(session.doc).toBe(doc);
		expect(session.selection).toBe(selection);
		expect(session.history).toBe(history);
		expect(session.history_index).toBe(history_index);
		expect(session.version).toBe(version);
		expect(notifications).toBe(0);
		expect(changes.length).toBe(0);
	});

	it('rejects malformed and unsafe ops before applying any of them', () => {
		const session = create_test_session();
		const doc = session.doc;
		const first: DocumentOperation = ['set', ['button_1', 'content'], text('Half')];
		const rejected: Array<[any, string]> = [
			[['teleport', 'button_1'], 'Unknown operation type'],
			[['set', 'button_1', text('x')], 'Malformed set'],
			[['create'], 'Malformed create'],
			[['set', ['button_1', 'id'], 'button_2'], 'id cannot change'],
			[['set', ['button_1', 'not_in_schema'], 'x'], 'not a property'],
			[['set', ['missing', 'content'], text('x')], 'does not exist'],
			[
				['create', { id: 'list_1', type: 'button', content: text('x'), href: '' }],
				'already exists'
			],
			[['delete', 'page_1'], 'document node'],
			[['splice', ['story_1', 'title'], -1, 0, 'x'], 'out of bounds'],
			[['splice', ['story_1', 'title'], 0, 99, ''], 'out of bounds'],
			[['splice', ['story_1', 'title'], 1.5, 0, 'x'], 'out of bounds']
		];
		for (const [op, message] of rejected) {
			expect(() => session.ingest([first, op])).toThrow(message);
		}
		expect(session.doc).toBe(doc);
		expect(content(session, ['button_1', 'content'])).toBe('Get started');
	});

	it('rejects ops that leave a node unreferenced', () => {
		const session = create_test_session();
		const doc = session.doc;

		// Drops list_1 from the body without deleting it
		expect(() =>
			session.ingest([['set', ['page_1', 'body'], nodes('story_1', 'story_1')]])
		).toThrow('unreferenced');
		expect(session.doc).toBe(doc);
	});

	it('makes a transaction created before the ingest stale', () => {
		const session = create_test_session();
		const tr = session.tr;
		tr.set(['button_1', 'href'], 'https://local.example');

		session.ingest([['set', ['button_1', 'content'], text('Foreign')]]);

		// Applying it would silently erase the foreign change
		expect(() => session.apply(tr)).toThrow('stale');
		expect(content(session, ['button_1', 'content'])).toBe('Foreign');
	});

	it('owns its copies of the ops', () => {
		const session = create_test_session();
		const changes = record(session);
		const value = text('Owned');
		const op: DocumentOperation = ['set', ['button_1', 'content'], value];

		session.ingest([op]);
		value.content = 'Mutated';
		op[2] = text('Replaced');

		expect(content(session, ['button_1', 'content'])).toBe('Owned');
		expect(changes[0].ops[0][2].content).toBe('Owned');
	});

	it('keeps foreign ops out of local undo', () => {
		const session = create_test_session();
		const tr = session.tr;
		tr.set(['button_1', 'href'], 'https://local.example');
		session.apply(tr);

		session.ingest([['set', ['story_1', 'title'], text('Foreign')]]);
		expect(session.history.length).toBe(1);
		session.undo();

		// The local edit is reverted, the foreign one persists
		expect(session.get(['button_1', 'href'])).toBe('https://github.com/michael/svedit');
		expect(content(session, title_path)).toBe('Foreign');
		expect(session.can_undo).toBe(false);
	});

	it('runs listeners after the selection and history were updated', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 5);
		const seen: Array<Record<string, unknown>> = [];
		session.on_change(() =>
			seen.push({ selection: session.selection, can_undo: session.can_undo })
		);

		session.ingest(insert_paragraph(session, 'remote_1', 0));

		expect(seen).toEqual([
			{ selection: caret(['page_1', 'body', 3, 'list_items', 0, 'content'], 5), can_undo: false }
		]);
	});

	it('delivers an ingest from inside a listener after the running delivery', () => {
		const session = create_test_session();
		const origins: string[] = [];
		session.on_change((change) => {
			origins.push(change.origin);
			if (change.origin === 'transaction') {
				session.ingest([['set', ['story_1', 'title'], text('Queued')]]);
			}
		});

		set_text(session, ['button_1', 'content'], 'Local');

		expect(origins).toEqual(['transaction', 'external']);
		expect(content(session, title_path)).toBe('Queued');
	});

	it('tracks nothing while ingesting', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 2);
		set_text(session, ['button_1', 'content'], 'Local');
		const ops = insert_paragraph(session, 'remote_1', 0);

		const { keys } = session.store.collect(() => session.ingest(ops));

		expect([...keys]).toEqual([]);
	});
});

describe('session.ingest history conflict policy', () => {
	it('drops a local entry that touched a node the ingest touched', () => {
		const session = create_test_session();
		set_text(session, ['button_1', 'content'], 'Local');

		session.ingest([['set', ['button_1', 'content'], text('Foreign')]]);

		expect(session.history.length).toBe(0);
		expect(session.can_undo).toBe(false);
		expect(session.undo()).toBeUndefined();
		expect(content(session, ['button_1', 'content'])).toBe('Foreign');
	});

	it('drops every entry older than the newest conflicting one and keeps the newer ones', () => {
		const session = create_test_session();
		set_text(session, ['story_1', 'title'], 'Older');
		set_text(session, ['button_1', 'content'], 'Conflicting');
		set_text(session, ['list_item_1', 'content'], 'Newer');

		session.ingest([['set', ['button_1', 'content'], text('Foreign')]]);

		expect(session.history.length).toBe(1);
		expect(session.history_index).toBe(0);
		session.undo();
		expect(content(session, ['list_item_1', 'content'])).toBe('first list item');
		expect(content(session, title_path)).toBe('Older');
		expect(session.can_undo).toBe(false);
	});

	it('does not let undo remove a block a peer inserted into the same array', () => {
		const session = create_test_session();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 3,
			focus_offset: 3
		};
		const tr = session.tr;
		tr.create(paragraph('local_1', 'Local'));
		tr.insert_nodes(['local_1']);
		session.apply(tr);

		session.ingest(insert_paragraph(session, 'remote_1', 0));

		expect(session.can_undo).toBe(false);
		expect(session.get(['page_1', 'body']).nodes).toEqual([
			'remote_1',
			'story_1',
			'story_1',
			'list_1',
			'local_1'
		]);
	});

	it('drops the first conflicting redo entry and every later one', () => {
		const session = create_test_session();
		set_text(session, ['story_1', 'title'], 'One');
		set_text(session, ['button_1', 'content'], 'Two');
		set_text(session, ['list_item_1', 'content'], 'Three');
		session.undo();
		session.undo();

		session.ingest([['set', ['list_item_1', 'content'], text('Foreign')]]);

		expect(session.history.length).toBe(2);
		expect(session.history_index).toBe(0);
		session.redo();
		expect(content(session, ['button_1', 'content'])).toBe('Two');
		expect(session.can_redo).toBe(false);
		expect(content(session, ['list_item_1', 'content'])).toBe('Foreign');

		const other = create_test_session();
		set_text(other, ['story_1', 'title'], 'One');
		set_text(other, ['button_1', 'content'], 'Two');
		set_text(other, ['list_item_1', 'content'], 'Three');
		other.undo();
		other.undo();
		other.ingest([['set', ['button_1', 'content'], text('Foreign')]]);
		expect(other.history.length).toBe(1);
		expect(other.can_redo).toBe(false);
		expect(other.can_undo).toBe(true);
	});

	it('does not hand dropped entries to on_history_spill', () => {
		const on_history_spill = vi.fn();
		const base = create_test_session();
		const session = new Session(base.schema, base.doc, base.config, {
			history_limit: 2,
			on_history_spill
		});
		set_text(session, ['button_1', 'content'], 'A');
		set_text(session, ['story_1', 'title'], 'B');

		session.ingest([['set', ['button_1', 'content'], text('Foreign')]]);
		expect(on_history_spill).not.toHaveBeenCalled();
		expect(session.history.length).toBe(1);

		// The kept entry is the only one that can spill later
		set_text(session, ['list_item_1', 'content'], 'C');
		set_text(session, ['list_item_2', 'content'], 'D');
		expect(on_history_spill).toHaveBeenCalledTimes(1);
		expect(on_history_spill.mock.calls[0][0].length).toBe(1);
		expect(on_history_spill.mock.calls[0][0][0].ops[0][1]).toEqual(['story_1', 'title']);
	});

	it('closes the typing batch when the open entry conflicts', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 11);
		type_text(session, 'a');

		session.ingest([['splice', ['story_1', 'title'], 0, 0, 'Z']]);
		expect(session.last_batch_started).toBeUndefined();
		type_text(session, 'b');

		// The pre-ingest entry is gone; 'b' starts a new one
		expect(content(session, title_path)).toBe('ZFirst storyab');
		expect(session.history.length).toBe(1);
		session.undo();
		expect(content(session, title_path)).toBe('ZFirst storya');
	});

	it('keeps the typing batch open for foreign ops elsewhere', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 11);
		type_text(session, 'a');

		session.ingest([['set', ['button_1', 'content'], text('Foreign')]]);
		type_text(session, 'b');

		expect(session.history.length).toBe(1);
		session.undo();
		expect(content(session, title_path)).toBe('First story');
		expect(content(session, ['button_1', 'content'])).toBe('Foreign');
	});

	it('rebases the stored selections of kept entries', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 10);
		// Touches story_1 only; stores the caret in list_item_1 before and after
		const tr = session.tr;
		tr.set(['story_1', 'layout'], 'stacked');
		session.apply(tr);

		// A peer removes the block before the list and shortens the item
		session.ingest([
			['set', ['page_1', 'body'], nodes('story_1', 'list_1')],
			['set', ['list_item_1', 'content'], text('first')]
		]);
		expect(session.history.length).toBe(1);
		const rebased = caret(['page_1', 'body', 1, 'list_items', 0, 'content'], 5);
		expect(session.history[0].selection_before).toEqual(rebased);
		expect(session.selection).toEqual(rebased);

		expect(() => session.undo()).not.toThrow();
		expect(session.get(['story_1', 'layout'])).toBe('image-left');
		expect(session.selection).toEqual(rebased);
		expect(session.can_undo).toBe(false);
	});

	it('undoes after an ingest shortened the text a stored selection points into', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 12);
		set_text(session, ['button_1', 'content'], 'Local');

		session.ingest([['set', ['list_item_1', 'content'], text('first')]]);

		expect(() => session.undo()).not.toThrow();
		expect(content(session, ['button_1', 'content'])).toBe('Get started');
		expect(session.selection).toEqual(caret(item_path, 5));
		expect(session.can_undo).toBe(false);
	});

	it('drops an entry whose undo would build a reference cycle after an ingest', () => {
		const schema = define_document_schema({
			page: {
				kind: 'document',
				properties: {
					body: {
						type: 'node_array',
						node_types: ['section', 'paragraph'],
						default_node_type: 'paragraph'
					}
				}
			},
			section: {
				kind: 'block',
				properties: {
					items: {
						type: 'node_array',
						node_types: ['section', 'paragraph'],
						default_node_type: 'paragraph'
					}
				}
			},
			paragraph: { kind: 'text', properties: { content: { type: 'text', allow_newlines: true } } }
		});
		const doc = {
			document_id: 'page',
			nodes: {
				page: { id: 'page', type: 'page', body: nodes('C') },
				C: { id: 'C', type: 'section', items: nodes('A') },
				A: { id: 'A', type: 'section', items: nodes('B') },
				B: { id: 'B', type: 'section', items: nodes('p') },
				p: { id: 'p', type: 'paragraph', content: text('Peer text') }
			}
		};
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

		const session = new Session(schema, doc, {});
		// The local user moves B out to the page: the entry touches page and A
		const tr = session.tr;
		tr.set(['page', 'body'], nodes('C', 'B'));
		tr.set(['A', 'items'], nodes());
		session.apply(tr);
		// A peer moves A into B. It touches C and B only, so the entry is kept,
		// but undoing it would put B back into A: a cycle A -> B -> A that
		// orphans A, B and the peer's paragraph. Redo replays the same way.
		session.ingest(
			[
				['set', ['C', 'items'], nodes()],
				['set', ['B', 'items'], nodes('p', 'A')]
			],
			{ origin: 'peer' }
		);
		expect(session.can_undo).toBe(true);
		const before = session.doc;
		const changes = record(session);

		expect(session.undo()).toBeUndefined();
		expect(session.doc).toBe(before);
		expect(session.can_undo).toBe(false);
		expect(changes).toEqual([]);
		expect(warn).toHaveBeenCalled();
	});
});

describe('session.ingest selection rebase', () => {
	it('keeps the caret on its block when a peer inserts a block above it', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 5);

		session.ingest(insert_paragraph(session, 'remote_1', 0));

		expect(session.selection).toEqual(caret(['page_1', 'body', 3, 'list_items', 0, 'content'], 5));
	});

	it('keeps the caret on its block when a peer deletes a block above it', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 5);

		session.ingest([['set', ['page_1', 'body'], nodes('story_1', 'list_1')]]);

		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'list_items', 0, 'content'], 5));
	});

	it('follows a reordered block', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 5);

		session.ingest([['set', ['page_1', 'body'], nodes('list_1', 'story_1', 'story_1')]]);

		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'list_items', 0, 'content'], 5));
	});

	it('keeps a caret on its occurrence of a shared node', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 1, 'title'], 3);

		session.ingest(insert_paragraph(session, 'remote_1', 1));

		expect(session.selection).toEqual(caret(['page_1', 'body', 2, 'title'], 3));
	});

	it('maps a node range and a gap caret by the blocks they cover', () => {
		const session = create_test_session();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 2,
			focus_offset: 3
		};
		session.ingest(insert_paragraph(session, 'remote_1', 0));
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 3,
			focus_offset: 4
		});

		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 1
		};
		session.ingest(insert_paragraph(session, 'remote_2', 0));
		expect(session.get(['page_1', 'body']).nodes[1]).toBe('remote_1');
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 2,
			focus_offset: 2
		});
	});

	it('rebases the path of a property selection', () => {
		const session = create_test_session();
		session.selection = { type: 'property', path: ['page_1', 'body', 1, 'image'] };

		session.ingest(insert_paragraph(session, 'remote_1', 0));

		expect(session.selection).toEqual({ type: 'property', path: ['page_1', 'body', 2, 'image'] });
	});

	it('clears the selection when its node is deleted', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 3);

		session.ingest([
			['set', ['list_1', 'list_items'], nodes('list_item_2')],
			['delete', 'list_item_1']
		]);

		expect(session.selection).toBeNull();
	});

	it('keeps the selection when its node is deleted and recreated with the same id', () => {
		const session = create_test_session();
		session.selection = caret(item_path, 3);

		session.ingest([
			['delete', 'list_item_1'],
			['create', { id: 'list_item_1', type: 'list_item', content: text('first list item') }]
		]);

		expect(session.selection).toEqual(caret(item_path, 3));
	});

	it('shifts a text caret across a foreign splice before it', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 5);

		session.ingest([['splice', ['story_1', 'title'], 0, 0, 'AB']]);

		expect(content(session, title_path)).toBe('ABFirst story');
		expect(session.selection).toEqual(caret(title_path, 7));
	});

	it('leaves a text caret alone when the foreign splice is after it', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 2);

		session.ingest([['splice', ['story_1', 'title'], 5, 0, 'XY']]);

		expect(session.selection).toEqual(caret(title_path, 2));
	});

	it('keeps the caret before foreign text inserted right at it', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 5);

		session.ingest([['splice', ['story_1', 'title'], 5, 0, 'XY']]);

		expect(content(session, title_path)).toBe('FirstXY story');
		expect(session.selection).toEqual(caret(title_path, 5));
	});

	it('collapses a caret inside a foreign deletion to its start', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 4);

		session.ingest([['splice', ['story_1', 'title'], 2, 5, '']]);

		expect(content(session, title_path)).toBe('Fitory');
		expect(session.selection).toEqual(caret(title_path, 2));
	});

	it('maps a caret across a whole-value set by the changed span', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 8);

		session.ingest([['set', ['story_1', 'title'], text('My first story')]]);

		expect(session.selection).toEqual(caret(title_path, 11));
	});

	it('clamps offsets after a whole-value set shrank the content', () => {
		const session = create_test_session();
		session.selection = caret(title_path, 11);

		session.ingest([['set', ['story_1', 'title'], text('Hi')]]);

		expect(session.selection).toEqual(caret(title_path, 2));
	});

	it('keeps the selection object and notifies no selection key for ops elsewhere', () => {
		const session = create_test_session();
		const selection = caret(item_path, 4);
		session.selection = selection;
		const notified: string[] = [];
		session.subscribe((keys) => notified.push(...keys));

		session.ingest([['set', ['button_1', 'content'], text('Elsewhere')]]);

		expect(session.selection).toBe(selection);
		expect(notified).not.toContain('selection');
		expect(notified.some((key) => key.startsWith('focus:'))).toBe(false);
	});
});
