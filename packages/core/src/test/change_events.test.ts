import { describe, it, expect, vi } from 'vitest';
import create_test_session from './create_test_session.js';
import Session from '../lib/Session.js';
import { apply_ops } from '../lib/ops.js';
import type { DocumentChange, Selection } from '../lib/types.js';

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

function title_caret(offset: number): Selection {
	return { type: 'text', path: ['story_1', 'title'], anchor_offset: offset, focus_offset: offset };
}

function set_button_content(
	session: Session<any>,
	content: string,
	{ batch = false }: { batch?: boolean } = {}
) {
	const tr = session.tr;
	tr.set(['button_1', 'content'], text(content));
	session.apply(tr, { batch });
}

function button_content(session: Session<any>): string {
	return session.get(['button_1', 'content']).content;
}

function record(session: Session<any>): DocumentChange[] {
	const changes: DocumentChange[] = [];
	session.on_change((change) => changes.push(change));
	return changes;
}

describe('session.on_change', () => {
	it('delivers the applied ops and their inverse for a transaction', () => {
		const session = create_test_session();
		const changes = record(session);
		const tr = session.tr;
		tr.set(['button_1', 'content'], text('Go'));
		session.apply(tr);

		expect(changes.length).toBe(1);
		expect(changes[0].origin).toBe('transaction');
		expect(changes[0].ops).toEqual([['set', ['button_1', 'content'], text('Go')]]);
		expect(changes[0].inverse_ops).toEqual([['set', ['button_1', 'content'], text('Get started')]]);
	});

	it('runs after the transition, so listeners see the new state everywhere', () => {
		const session = create_test_session();
		session.selection = title_caret(0);
		const seen: Array<Record<string, unknown>> = [];
		session.on_change(() => {
			seen.push({
				title: session.get(['story_1', 'title']).content,
				selection: session.selection,
				history_length: session.history.length,
				history_index: session.history_index,
				can_undo: session.can_undo
			});
		});
		const tr = session.tr;
		tr.insert_text('X');
		session.apply(tr);

		expect(seen).toEqual([
			{
				title: 'XFirst story',
				selection: title_caret(1),
				history_length: 1,
				history_index: 0,
				can_undo: true
			}
		]);
	});

	it('runs after the framework tracker was triggered', () => {
		const order: string[] = [];
		const base = create_test_session();
		const session = new Session(base.schema, base.doc, base.config, {
			tracker: {
				track: () => {},
				trigger: (keys) => {
					if ([...keys].includes('doc')) order.push('trigger');
				}
			}
		});
		session.on_change(() => order.push('listener'));
		order.length = 0;
		set_button_content(session, 'Go');
		expect(order).toEqual(['trigger', 'listener']);
	});

	it('waits for the outermost store batch', () => {
		const session = create_test_session();
		const changes = record(session);
		session.store.batch(() => {
			set_button_content(session, 'One');
			set_button_content(session, 'Two');
			expect(changes.length).toBe(0);
		});
		expect(changes.map((change) => change.ops[0][2].content)).toEqual(['One', 'Two']);
	});

	it('sends no event for a transaction without ops', () => {
		const session = create_test_session();
		const changes = record(session);
		const tr = session.tr;
		tr.set_selection(title_caret(3));
		session.apply(tr);
		expect(changes).toEqual([]);
	});

	it('sends no event when apply throws', () => {
		const session = create_test_session();
		const changes = record(session);

		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 2,
			focus_offset: 3
		};
		const invalid = session.tr;
		invalid.set(['page_1', 'body'], { nodes: [], marks: [], annotations: [] });
		expect(() => session.apply(invalid)).toThrow('out of bounds');
		session.selection = null;

		const stale = session.tr;
		stale.set(['button_1', 'content'], text('Stale'));
		set_button_content(session, 'Fresh');
		changes.length = 0;
		expect(() => session.apply(stale)).toThrow(/stale/);

		expect(changes).toEqual([]);
	});

	it('delivers undo and redo with paired inverse ops', () => {
		const session = create_test_session();
		set_button_content(session, 'One');
		const changes = record(session);

		const doc_before_undo = session.doc;
		session.undo();
		const doc_after_undo = session.doc;
		session.redo();
		const doc_after_redo = session.doc;

		expect(changes.map((change) => change.origin)).toEqual(['undo', 'redo']);
		const [undo, redo] = changes;
		expect(undo.ops).toEqual([['set', ['button_1', 'content'], text('Get started')]]);
		expect(undo.inverse_ops).toEqual([['set', ['button_1', 'content'], text('One')]]);
		expect(redo.ops).toEqual([['set', ['button_1', 'content'], text('One')]]);
		expect(redo.inverse_ops).toEqual([['set', ['button_1', 'content'], text('Get started')]]);

		// Applying the inverse ops in reverse order reverts each change
		const revert = (change: DocumentChange) => [...change.inverse_ops].reverse();
		expect(apply_ops(doc_after_undo, revert(undo)).nodes.button_1).toEqual(
			doc_before_undo.nodes.button_1
		);
		expect(apply_ops(doc_after_redo, revert(redo)).nodes.button_1).toEqual(
			doc_after_undo.nodes.button_1
		);
	});

	it('pairs ops and inverse ops for multi-op undo', () => {
		const session = create_test_session();
		const tr = session.tr;
		tr.set(['button_1', 'content'], text('A'));
		tr.set(['story_1', 'title'], text('B'));
		session.apply(tr);
		const doc_after_apply = session.doc;
		const changes = record(session);
		session.undo();
		const [undo] = changes;
		expect(undo.ops.map((op) => op[1][0])).toEqual(['story_1', 'button_1']);
		const redone = apply_ops(session.doc, [...undo.inverse_ops].reverse());
		expect(redone.nodes.button_1).toEqual(doc_after_apply.nodes.button_1);
		expect(redone.nodes.story_1).toEqual(doc_after_apply.nodes.story_1);
	});

	it('sends one event per apply while batching merges history entries', () => {
		const session = create_test_session();
		const changes = record(session);
		set_button_content(session, 'One', { batch: true });
		set_button_content(session, 'Two', { batch: true });
		expect(changes.length).toBe(2);
		expect(session.history.length).toBe(1);
	});

	it('keeps delivered arrays unchanged when a later apply batches into the same entry', () => {
		const session = create_test_session();
		const changes = record(session);
		set_button_content(session, 'One', { batch: true });
		const first_ops = changes[0].ops;
		const first_inverse_ops = changes[0].inverse_ops;
		set_button_content(session, 'Two', { batch: true });
		expect(first_ops.length).toBe(1);
		expect(first_inverse_ops.length).toBe(1);
		expect(session.history[0].ops.length).toBe(2);
	});

	it('unsubscribes, and unsubscribing twice is harmless', () => {
		const session = create_test_session();
		const first: DocumentChange[] = [];
		const second: DocumentChange[] = [];
		const listener = (change: DocumentChange) => first.push(change);
		const unsubscribe = session.on_change(listener);
		session.on_change((change) => second.push(change));
		set_button_content(session, 'One');
		unsubscribe();
		unsubscribe();
		set_button_content(session, 'Two');
		expect(first.length).toBe(1);
		expect(second.length).toBe(2);
	});

	it('isolates a throwing listener', () => {
		const session = create_test_session();
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		session.on_change(() => {
			throw new Error('listener failed');
		});
		const changes = record(session);

		expect(() => set_button_content(session, 'One')).not.toThrow();
		expect(changes.length).toBe(1);
		expect(session.history.length).toBe(1);
		expect(error).toHaveBeenCalled();
		session.undo();
		expect(button_content(session)).toBe('Get started');
		expect(changes.length).toBe(2);
		error.mockRestore();
	});

	it('delivers re-entrant commits in commit order to every listener', () => {
		const session = create_test_session();
		session.selection = title_caret(0);
		const first: DocumentChange[] = [];
		const second: DocumentChange[] = [];
		let inner_selection: Selection | null = null;
		session.on_change((change) => {
			first.push(change);
			if (change.origin !== 'transaction' || first.length > 1) return;
			// A normalizer that reacts to a change with a change of its own
			const tr = session.tr;
			inner_selection = tr.selection;
			tr.set(['button_1', 'content'], text('Inner'));
			session.apply(tr);
		});
		session.on_change((change) => second.push(change));

		const original = session.doc;
		const tr = session.tr;
		tr.insert_text('X');
		session.apply(tr);

		const contents = (changes: DocumentChange[]) => changes.map((change) => change.ops[0][1][0]);
		expect(contents(first)).toEqual(['story_1', 'button_1']);
		expect(contents(second)).toEqual(['story_1', 'button_1']);
		// The inner transaction was built on the settled outer state
		expect(inner_selection).toEqual(title_caret(1));
		// History order matches document order, so undoing twice restores the original
		expect(session.history.map((entry) => entry.ops[0][1][0])).toEqual(['story_1', 'button_1']);
		session.undo();
		session.undo();
		expect(session.doc.nodes.story_1).toEqual(original.nodes.story_1);
		expect(session.doc.nodes.button_1).toEqual(original.nodes.button_1);
	});

	it('sends no event for a document assignment', () => {
		const session = create_test_session();
		const changes = record(session);
		const next = { ...session.doc, nodes: { ...session.doc.nodes } };
		next.nodes.button_1 = { ...next.nodes.button_1, content: text('Replaced') };
		session.doc = next;
		expect(button_content(session)).toBe('Replaced');
		expect(changes).toEqual([]);
	});

	it('does nothing without listeners', () => {
		const session = create_test_session();
		const unsubscribe = session.on_change(() => {});
		unsubscribe();
		set_button_content(session, 'One');
		session.undo();
		session.redo();
		expect(button_content(session)).toBe('One');
	});
});
