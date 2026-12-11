import { describe, it, expect, vi } from 'vitest';
import create_test_session from './create_test_session.js';
import Session from '../lib/Session.js';
import { apply_ops } from '../lib/ops.js';
import { op_node_id } from '../lib/index.js';
import type { Document, DocumentOperation, HistoryEntry, SessionOptions } from '../lib/types.js';

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

function create_session(options: SessionOptions = {}): Session<any> {
	const base = create_test_session();
	return new Session(base.schema, base.doc, base.config, options);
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

function button_content(doc: Document): string {
	return doc.nodes.button_1.content.content;
}

describe('history_limit and on_history_spill', () => {
	it('spills the oldest entries, oldest first, when the limit is exceeded', () => {
		const spills: HistoryEntry[][] = [];
		const session = create_session({
			history_limit: 2,
			on_history_spill: (entries) => spills.push(entries)
		});
		set_button_content(session, 'One');
		set_button_content(session, 'Two');
		expect(spills).toEqual([]);
		set_button_content(session, 'Three');

		expect(session.history.length).toBe(2);
		expect(session.history_index).toBe(1);
		expect(spills.length).toBe(1);
		expect(spills[0].map((entry) => entry.ops[0][2].content)).toEqual(['One']);
	});

	it('undo cannot reach a spilled entry', () => {
		const session = create_session({ history_limit: 2 });
		set_button_content(session, 'One');
		set_button_content(session, 'Two');
		set_button_content(session, 'Three');

		session.undo();
		session.undo();
		expect(session.can_undo).toBe(false);
		expect(session.undo()).toBeUndefined();
		expect(button_content(session.doc)).toBe('One');
		expect(session.can_redo).toBe(true);
	});

	it('merges batched applies into the retained entry without spilling', () => {
		const spill = vi.fn();
		const session = create_session({ history_limit: 1, on_history_spill: spill });
		set_button_content(session, 'One', { batch: true });
		set_button_content(session, 'Two', { batch: true });
		set_button_content(session, 'Three', { batch: true });
		expect(session.history.length).toBe(1);
		expect(spill).not.toHaveBeenCalled();
		set_button_content(session, 'Four');
		expect(spill).toHaveBeenCalledTimes(1);
		expect(session.history.length).toBe(1);
		expect(session.history_index).toBe(0);
	});

	it('discards the redo tail instead of spilling it', () => {
		const spills: HistoryEntry[][] = [];
		const session = create_session({
			history_limit: 2,
			on_history_spill: (entries) => spills.push(entries)
		});
		set_button_content(session, 'One');
		set_button_content(session, 'Two');
		session.undo();
		set_button_content(session, 'Other');
		expect(spills).toEqual([]);
		expect(session.history.map((entry) => entry.ops[0][2].content)).toEqual(['One', 'Other']);
		set_button_content(session, 'Last');
		expect(spills.flat().map((entry) => entry.ops[0][2].content)).toEqual(['One']);
	});

	it('never mutates a spilled entry afterwards', () => {
		const spills: HistoryEntry[][] = [];
		const session = create_session({
			history_limit: 1,
			on_history_spill: (entries) => spills.push(entries)
		});
		set_button_content(session, 'One');
		const first_entry = session.history[0];
		const first_ops = first_entry.ops;
		set_button_content(session, 'Two', { batch: true });
		set_button_content(session, 'Three', { batch: true });
		expect(spills[0][0]).toBe(first_entry);
		expect(first_entry.ops).toBe(first_ops);
		expect(first_ops.length).toBe(1);
	});

	it('isolates a throwing spill callback', () => {
		const error = vi.spyOn(console, 'error').mockImplementation(() => {});
		const session = create_session({
			history_limit: 1,
			on_history_spill: () => {
				throw new Error('spill failed');
			}
		});
		set_button_content(session, 'One');
		expect(() => set_button_content(session, 'Two')).not.toThrow();
		expect(session.history.length).toBe(1);
		expect(error).toHaveBeenCalled();
		error.mockRestore();
	});

	it('calls the spill callback after the transition, so it sees settled state', () => {
		let seen: { length: number; index: number; content: string } | null = null;
		const session: Session<any> = create_session({
			history_limit: 1,
			on_history_spill: () => {
				seen = {
					length: session.history.length,
					index: session.history_index,
					content: session.get(['button_1', 'content']).content
				};
			}
		});
		set_button_content(session, 'One');
		set_button_content(session, 'Two');
		expect(seen).toEqual({ length: 1, index: 0, content: 'Two' });
	});

	it('wakes subscribers once per apply that spills and tracks nothing', () => {
		const session = create_session({ history_limit: 1, on_history_spill: () => {} });
		set_button_content(session, 'One');
		let notifications = 0;
		session.subscribe(() => (notifications += 1));
		const tr = session.tr;
		tr.set(['button_1', 'content'], text('Two'));
		const { keys } = session.store.collect(() => session.apply(tr));
		expect(notifications).toBe(1);
		expect([...keys]).toEqual([]);
	});

	it('accepts positive integers and Infinity, rejects everything else', () => {
		expect(() => create_session({ history_limit: 1 })).not.toThrow();
		expect(() => create_session({ history_limit: Infinity })).not.toThrow();
		for (const history_limit of [0, -1, 1.5, NaN, -Infinity]) {
			expect(() => create_session({ history_limit })).toThrow('history_limit');
		}
	});

	it('replays spilled and retained entries onto the initial document', () => {
		const base = create_test_session();
		const initial = base.doc;
		const spilled: HistoryEntry[] = [];
		const session = new Session(base.schema, initial, base.config, {
			history_limit: 2,
			on_history_spill: (entries) => spilled.push(...entries)
		});
		set_button_content(session, 'One');
		set_button_content(session, 'Two');
		set_button_content(session, 'Three');
		set_button_content(session, 'Four');
		session.undo();

		const ops = (entries: HistoryEntry[]) => entries.flatMap((entry) => entry.ops);
		// The first version after the initial document
		expect(button_content(apply_ops(initial, spilled[0].ops))).toBe('One');
		// The current document: spilled entries plus the applied part of history,
		// without the undone redo tail
		const applied = session.history.slice(0, session.history_index + 1);
		const head = apply_ops(initial, ops([...spilled, ...applied]));
		expect(button_content(head)).toBe('Three');
		expect(head.nodes).toEqual(session.doc.nodes);
		// The base document is left as it was
		expect(button_content(initial)).toBe('Get started');
	});
});

describe('apply_ops', () => {
	it('returns a new document and leaves the input and the ops untouched', () => {
		const session = create_test_session();
		const doc = session.doc;
		const value = text('Replayed');
		const ops: DocumentOperation[] = [['set', ['button_1', 'content'], value]];
		const result = apply_ops(doc, ops);

		expect(result).not.toBe(doc);
		expect(result.nodes).not.toBe(doc.nodes);
		expect(button_content(result)).toBe('Replayed');
		expect(button_content(doc)).toBe('Get started');
		// The result does not alias the op values
		expect(result.nodes.button_1.content).not.toBe(value);
		result.nodes.button_1.content.content = 'Mutated';
		expect(value.content).toBe('Replayed');
		expect(button_content(session.doc)).toBe('Get started');
		// Untouched nodes keep their identity
		expect(result.nodes.story_1).toBe(doc.nodes.story_1);
	});

	it('applies create and delete ops', () => {
		const session = create_test_session();
		const created = apply_ops(session.doc, [
			['create', { id: 'button_2', type: 'button', content: text('New'), href: '' }]
		]);
		expect(created.nodes.button_2.content.content).toBe('New');
		const deleted = apply_ops(created, [['delete', 'button_2']]);
		expect(deleted.nodes.button_2).toBeUndefined();
	});

	it('rewinds an entry with its inverse ops in reverse order', () => {
		const session = create_test_session();
		const before = session.doc;
		const tr = session.tr;
		tr.set(['button_1', 'content'], text('A'));
		tr.set(['story_1', 'title'], text('B'));
		session.apply(tr);
		const entry = session.history[0];
		const rewound = apply_ops(session.doc, [...entry.inverse_ops].reverse());
		expect(rewound.nodes).toEqual(before.nodes);
	});

	it('throws for an unknown op type', () => {
		const session = create_test_session();
		expect(() => apply_ops(session.doc, [['move', 'button_1', 'story_1']])).toThrow(
			'Unknown operation type'
		);
	});
});

describe('op_node_id', () => {
	it('returns the id of the node an op addresses', () => {
		expect(op_node_id(['set', ['button_1', 'content'], text('A')])).toBe('button_1');
		expect(op_node_id(['create', { id: 'button_2', type: 'button' }])).toBe('button_2');
		expect(op_node_id(['delete', 'button_2'])).toBe('button_2');
	});
});
