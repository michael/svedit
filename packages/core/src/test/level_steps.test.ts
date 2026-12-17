import { describe, it, expect } from 'vitest';
import Session from '../lib/Session.js';
import { define_document_schema } from '../lib/doc_utils.js';
import { LevelStepCommand } from '../lib/Command.js';
import type { DocumentNode, DocumentPath, NodeSelection } from '../lib/types.js';

// The arrow keys walk the positions where levels meet (LevelStepCommand):
// out of an array at its first or last gap, into the array a neighbouring
// node starts or ends with, one level per press, the same positions both
// ways.

const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: { type: 'node_array', node_types: ['paragraph', 'section', 'accordion'] }
		}
	},
	paragraph: { kind: 'text', properties: { content: { type: 'text', allow_newlines: true } } },
	section: {
		kind: 'block',
		properties: { children: { type: 'node_array', node_types: ['paragraph', 'section'] } }
	},
	accordion: {
		kind: 'block',
		properties: { items: { type: 'node_array', node_types: ['accordion_item'] } }
	},
	accordion_item: {
		kind: 'block',
		properties: {
			question: { type: 'text', allow_newlines: false },
			answer: { type: 'node_array', node_types: ['paragraph'] }
		}
	}
});

const text = (content: string) => ({ content, marks: [], annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/**
 *   body       [p_top, sec_a, p_end, acc]
 *   sec_a      [p_a1, sec_b]
 *   sec_b      [p_b1, p_b2]
 *   acc        [item]      an accordion item: a question, then its answer
 *   item       answer [p_ans]
 */
function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const p = (id: string) => add({ id, type: 'paragraph', content: text(id) });
	const sec_b = add({ id: 'sec_b', type: 'section', children: array([p('p_b1'), p('p_b2')]) });
	const sec_a = add({ id: 'sec_a', type: 'section', children: array([p('p_a1'), sec_b]) });
	const item = add({
		id: 'item',
		type: 'accordion_item',
		question: text('Question'),
		answer: array([p('p_ans')])
	});
	const acc = add({ id: 'acc', type: 'accordion', items: array([item]) });
	add({ id: 'page_1', type: 'page', body: array([p('p_top'), sec_a, p('p_end'), acc]) });
	return new Session(
		schema,
		{ document_id: 'page_1', nodes },
		{ generate_id: () => crypto.randomUUID() }
	);
}

const body: DocumentPath = ['page_1', 'body'];
const a = [...body, 1, 'children'];
const b = [...a, 1, 'children'];
const answer = [...body, 3, 'items', 0, 'answer'];
const caret = (path: DocumentPath, offset: number): NodeSelection => ({
	type: 'node',
	path,
	anchor_offset: offset,
	focus_offset: offset
});

/** Presses a direction until it is disabled, and returns every caret on the way. */
function walk(session: ReturnType<typeof make_session>, direction: 'before' | 'after') {
	const step = new LevelStepCommand(direction, { session, editable: true });
	const seen = [];
	while (step.is_enabled()) {
		step.execute();
		seen.push(session.selection);
	}
	return seen;
}

describe('LevelStepCommand', () => {
	it('walks out of the levels that end together and back in, the same positions both ways', () => {
		const session = make_session();
		session.selection = caret(b, 2);
		expect(walk(session, 'after'), 'out').toEqual([caret(a, 2), caret(body, 2)]);
		expect(walk(session, 'before'), 'and back in').toEqual([caret(a, 2), caret(b, 2)]);
	});

	it('reads left and right in the writing direction of the canvas', () => {
		const session = make_session();
		const canvas_el = document.createElement('div');
		document.body.append(canvas_el);
		const right = new LevelStepCommand('right', { session, editable: true, canvas_el });
		session.selection = caret(b, 2);
		right.execute();
		expect(session.selection, 'right steps after left to right').toEqual(caret(a, 2));
		canvas_el.dir = 'rtl';
		right.execute();
		expect(session.selection, 'and before right to left').toEqual(caret(b, 2));
		canvas_el.remove();
		// At sec_b's last gap the node before is a paragraph: the native caret
		// takes over and goes into its text
		expect(new LevelStepCommand('before', { session, editable: true }).is_enabled()).toBe(false);
	});

	it('walks into the levels that start together and back out', () => {
		const session = make_session();
		session.selection = caret(body, 1);
		expect(walk(session, 'after'), 'in').toEqual([caret(a, 0)]);
		expect(walk(session, 'before'), 'and back out').toEqual([caret(body, 1)]);
	});

	it('leaves an array only across the edge of its node', () => {
		const session = make_session();
		// The answer is not where the item starts (its question is), so its
		// first gap keeps the native caret, which goes into the question
		session.selection = caret(answer, 0);
		expect(new LevelStepCommand('before', { session, editable: true }).is_enabled()).toBe(false);
		// It is where the item ends: out after the item, and back in
		session.selection = caret(answer, 1);
		expect(walk(session, 'after')).toEqual([caret([...body, 3, 'items'], 1), caret(body, 4)]);
		expect(walk(session, 'before')).toEqual([caret([...body, 3, 'items'], 1), caret(answer, 1)]);
	});

	it('is disabled for an expanded node selection, a text selection and a read-only editor', () => {
		const session = make_session();
		session.selection = { type: 'node', path: b, anchor_offset: 1, focus_offset: 2 };
		expect(new LevelStepCommand('after', { session, editable: true }).is_enabled()).toBe(false);
		session.selection = {
			type: 'text',
			path: [...b, 1, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		expect(new LevelStepCommand('after', { session, editable: true }).is_enabled()).toBe(false);
		session.selection = caret(b, 2);
		expect(new LevelStepCommand('after', { session, editable: false }).is_enabled()).toBe(false);
	});
});
