import { describe, it, expect } from 'vitest';
import create_test_session from './create_test_session.js';
import { apply_op, op_node_id } from '../lib/doc_utils.js';
import { apply_ops } from '../lib/ops.js';
import { get_char_length } from '../lib/utils.js';
import type Session from '../lib/Session.js';
import type {
	Attachment,
	DocumentChange,
	DocumentOperation,
	DocumentPath,
	Text
} from '../lib/types.js';

const title_path = ['story_1', 'title'];
const description_path = ['story_1', 'description'];

function text(content: string, marks: Attachment[] = [], annotations: Attachment[] = []): Text {
	return { content, marks, annotations };
}

function set_caret(session: Session<any>, offset: number, path: DocumentPath = title_path) {
	session.selection = { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

function select(session: Session<any>, anchor_offset: number, focus_offset: number) {
	session.selection = { type: 'text', path: title_path, anchor_offset, focus_offset };
}

/** One keystroke, batched like apply_input */
function press_key(session: Session<any>, char: string) {
	session.apply(session.tr.insert_text(char), { batch: true });
}

function backspace(session: Session<any>) {
	session.apply(session.tr.delete_selection('backward'));
}

function current_entry(session: Session<any>) {
	return session.history[session.history_index];
}

function title(session: Session<any>): Text {
	return session.get(title_path);
}

function set_value(session: Session<any>, path: DocumentPath, value: Text) {
	session.apply(session.tr.set(path, value));
	// The set is not part of what a test checks
	session.history = [];
	session.history_index = -1;
}

/** A session whose story titles allow a strong mark and comment annotations. */
function create_annotated_session(): Session<any> {
	const session = create_test_session();
	session.schema.strong = { kind: 'mark', properties: {} };
	session.schema.comment = { kind: 'annotation', properties: {} };
	session.schema.story.properties.title.mark_types = ['strong'];
	session.schema.story.properties.title.annotation_types = ['comment'];
	return session;
}

function annotate(session: Session<any>, start: number, end: number): Attachment {
	select(session, start, end);
	session.apply(session.tr.toggle_annotation('comment', {}));
	return title(session).annotations.at(-1)!;
}

function mark(session: Session<any>, start: number, end: number): Attachment {
	select(session, start, end);
	session.apply(session.tr.toggle_mark('strong'));
	return title(session).marks.at(-1)!;
}

/** Undo and redo the current entry; both must restore the exact values. */
function expect_exact_undo_redo(session: Session<any>, path: DocumentPath, before: Text) {
	const after = structuredClone(session.get(path));
	session.undo();
	expect(session.get(path)).toEqual(before);
	session.redo();
	expect(session.get(path)).toEqual(after);
}

describe('splice op', () => {
	it('records a single small splice op for text insertion', () => {
		const session = create_test_session();
		set_caret(session, 5);
		session.apply(session.tr.insert_text('XY'));

		expect(title(session).content).toBe('FirstXY story');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 5, 0, 'XY']]);
		expect(current_entry(session).inverse_ops).toEqual([
			['splice', ['story_1', 'title'], 5, 2, '']
		]);
		expect(session.selection).toMatchObject({ anchor_offset: 7, focus_offset: 7 });
	});

	it('replaces a range in one splice, with undo and redo', () => {
		const session = create_test_session();
		session.apply(session.tr.splice(title_path, 0, 5, 'Last'));

		expect(title(session).content).toBe('Last story');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 0, 5, 'Last']]);
		expect(current_entry(session).inverse_ops).toEqual([
			['splice', ['story_1', 'title'], 0, 4, 'First']
		]);
		session.undo();
		expect(title(session).content).toBe('First story');
		session.redo();
		expect(title(session).content).toBe('Last story');
	});

	it('records a text deletion as a splice', () => {
		const session = create_test_session();
		set_caret(session, 5);
		backspace(session);

		expect(title(session).content).toBe('Firs story');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 4, 1, '']]);
		expect(current_entry(session).inverse_ops).toEqual([
			['splice', ['story_1', 'title'], 4, 0, 't']
		]);
		expect(session.selection).toMatchObject({ anchor_offset: 4, focus_offset: 4 });
	});

	it('validates its arguments before recording anything', () => {
		const tr = create_test_session().tr;
		expect(() => tr.splice(title_path, 0, 99, '')).toThrow('out of bounds');
		expect(() => tr.splice(title_path, -1, 0, 'x')).toThrow('out of bounds');
		expect(() => tr.splice(title_path, 0.5, 0, 'x')).toThrow('out of bounds');
		expect(() => tr.splice(title_path, 0, 1.5, 'x')).toThrow('out of bounds');
		expect(() => tr.splice(['story_1', 'layout'], 0, 0, 'x')).toThrow('text property');
		expect(() => tr.splice(title_path, 0, 0, undefined as unknown as string)).toThrow('string');
		expect(tr.ops).toEqual([]);
	});

	it('records nothing for a splice that changes nothing', () => {
		const session = create_test_session();
		const tr = session.tr;
		tr.splice(title_path, 3, 0, '');
		expect(tr.ops).toEqual([]);
		expect(tr.doc).toBe(session.doc);
	});

	it('normalizes an index path to the node id', () => {
		const session = create_test_session();
		const index = session.get(['page_1', 'body']).nodes.indexOf('story_1');
		const tr = session.tr;
		tr.splice(['page_1', 'body', index, 'title'], 0, 0, 'A ');
		expect(tr.ops).toEqual([['splice', ['story_1', 'title'], 0, 0, 'A ']]);
		expect(tr.modified_node_ids).toEqual(['story_1']);
	});

	it('rejects malformed splice ops at the op application layer', () => {
		// Op streams may bypass Transaction (replay, apply_ops); the
		// application layer fails with a clear error instead of a deep
		// TypeError or wrong content
		const session = create_test_session();
		const draft = { ...session.doc, nodes: { ...session.doc.nodes } };
		expect(() => apply_op(draft, ['splice', ['story_1', 'layout'], 0, 0, 'x'])).toThrow(
			'annotated text'
		);
		expect(() => apply_op(draft, ['splice', ['missing', 'title'], 0, 0, 'x'])).toThrow(
			'annotated text'
		);
		expect(() => apply_op(draft, ['splice', ['story_1', 'title'], 10, 5, ''])).toThrow(
			'out of bounds'
		);
		expect(() => apply_op(draft, ['splice', ['story_1', 'title'], 0, 0, 7])).toThrow(
			'out of bounds'
		);
		expect(draft.nodes.story_1).toBe(session.doc.nodes.story_1);
	});

	it('is replayed by apply_ops and named by op_node_id', () => {
		const session = create_test_session();
		const op: DocumentOperation = ['splice', ['story_1', 'title'], 0, 5, 'Last'];
		const doc = apply_ops(session.doc, [op]);
		expect(doc.nodes.story_1.title.content).toBe('Last story');
		expect(session.doc.nodes.story_1.title.content).toBe('First story');
		expect(op_node_id(op)).toBe('story_1');
	});

	it('handles grapheme offsets, not UTF-16 units', () => {
		const session = create_test_session();
		set_value(session, title_path, text('😀ab'));
		set_caret(session, 1);
		session.apply(session.tr.insert_text('X'));

		expect(title(session).content).toBe('😀Xab');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 1, 0, 'X']]);
		expect(session.selection).toMatchObject({ anchor_offset: 2 });
	});

	it('notifies the edited node on undo and redo of typing', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		const keys: string[][] = [];
		session.subscribe((changed) => keys.push([...changed]));

		session.undo();
		expect(keys.at(-1)).toContain('node:story_1');
		expect(session.inspect(title_path)).toBeTruthy();
		expect(title(session).content).toBe('First story');
		session.redo();
		expect(keys.at(-1)).toContain('node:story_1');
		expect(title(session).content).toBe('First storya');
	});
});

describe('splice ranges and inverses', () => {
	it('expands an annotation when typing inside it, with a lossless inverse', () => {
		const session = create_annotated_session();
		annotate(session, 0, 5);
		set_caret(session, 2);
		session.apply(session.tr.insert_text('ab'));

		expect(title(session).content).toBe('Fiabrst story');
		expect(title(session).annotations[0]).toMatchObject({ start_offset: 0, end_offset: 7 });
		expect(current_entry(session).inverse_ops[0].length).toBe(5);

		session.undo();
		expect(title(session).content).toBe('First story');
		expect(title(session).annotations[0]).toMatchObject({ start_offset: 0, end_offset: 5 });
	});

	it('keeps typing at either edge of a mark outside it', () => {
		const session = create_annotated_session();
		mark(session, 0, 5);
		set_caret(session, 5);
		session.apply(session.tr.insert_text('X'));
		expect(title(session).marks[0]).toMatchObject({ start_offset: 0, end_offset: 5 });
		set_caret(session, 0);
		session.apply(session.tr.insert_text('Y'));
		expect(title(session).content).toBe('YFirstX story');
		expect(title(session).marks[0]).toMatchObject({ start_offset: 1, end_offset: 6 });
	});

	it('carries prior ranges on the inverse when a deletion cuts an annotation', () => {
		const session = create_annotated_session();
		annotate(session, 3, 8);
		select(session, 1, 5);
		const before = structuredClone(title(session));
		session.apply(session.tr.delete_selection());

		expect(title(session).content).toBe('F story');
		expect(title(session).annotations[0]).toMatchObject({ start_offset: 1, end_offset: 4 });
		expect(current_entry(session).inverse_ops[0].length).toBe(6);
		expect_exact_undo_redo(session, title_path, before);
	});

	it('restores a mark exactly after backspace at its end and at its start', () => {
		const session = create_annotated_session();
		mark(session, 0, 5);
		set_caret(session, 5);
		const before = structuredClone(title(session));
		backspace(session);
		expect(title(session).marks[0]).toMatchObject({ start_offset: 0, end_offset: 4 });
		expect(current_entry(session).inverse_ops[0].length).toBe(6);
		expect_exact_undo_redo(session, title_path, before);

		session.undo();
		set_caret(session, 1);
		backspace(session);
		expect(title(session).content).toBe('irst story');
		expect(title(session).marks[0]).toMatchObject({ start_offset: 0, end_offset: 4 });
		expect_exact_undo_redo(session, title_path, before);
	});

	it('cascade-deletes a fully deleted attachment node and restores it on undo', () => {
		const session = create_annotated_session();
		const range = annotate(session, 6, 11);
		const strong = mark(session, 0, 5);
		select(session, 5, 11);
		const before = structuredClone(title(session));
		session.apply(session.tr.delete_selection());

		expect(title(session).content).toBe('First');
		expect(title(session).annotations).toEqual([]);
		expect(session.get(range.node_id)).toBeUndefined();
		expect(session.get(strong.node_id)).toBeTruthy();
		expect(current_entry(session).ops).toContainEqual(['delete', range.node_id]);

		session.undo();
		expect(session.get(range.node_id)).toBeTruthy();
		expect(title(session)).toEqual(before);
		session.redo();
		expect(session.get(range.node_id)).toBeUndefined();
		expect(title(session).annotations).toEqual([]);
	});

	it('does not share range objects between the document and history ops', () => {
		const session = create_annotated_session();
		annotate(session, 3, 8);
		select(session, 1, 5);
		session.apply(session.tr.delete_selection());
		const inverse = current_entry(session).inverse_ops[0];
		session.undo();
		expect(title(session).annotations).toEqual(inverse[5].annotations);
		expect(title(session).annotations).not.toBe(inverse[5].annotations);
		expect(title(session).annotations[0]).not.toBe(inverse[5].annotations[0]);
	});
});

// Every case where grapheme clusters merge across the edit. Grapheme
// offsets cannot describe these exactly, so they are recorded as set ops.
describe('splices where grapheme clusters merge', () => {
	const cases = [
		{ name: 'a Thai vowel typed mid-text', before: 'กา', at: 1, insert: 'ี', after: 'กีา' },
		{ name: 'a Thai vowel typed at the end', before: 'ก', at: 1, insert: 'ี', after: 'กี' },
		{ name: 'a Hindi matra typed mid-text', before: 'कर', at: 1, insert: 'ि', after: 'किर' },
		{ name: 'a combining acute typed mid-text', before: 'ex', at: 1, insert: '́', after: 'éx' },
		{ name: 'a combining acute typed at the end', before: 'ab', at: 2, insert: '́', after: 'ab́' },
		{
			name: 'a regional indicator typed before a flag',
			before: '🇩🇪x',
			at: 0,
			insert: '🇺',
			after: '🇺🇩🇪x'
		}
	];
	for (const { name, before, at, insert, after } of cases) {
		it(`undoes and redoes ${name} exactly`, () => {
			const session = create_test_session();
			set_value(session, title_path, text(before));
			set_caret(session, at);
			press_key(session, insert);

			expect(title(session).content).toBe(after);
			expect(current_entry(session).ops[0][0]).toBe('set');
			const caret = session.selection as { anchor_offset: number };
			expect(caret.anchor_offset).toBeLessThanOrEqual(get_char_length(after));
			expect_exact_undo_redo(session, title_path, text(before));
		});
	}

	it('keeps the caret right after the merged cluster', () => {
		const session = create_test_session();
		set_value(session, title_path, text('กา'));
		set_caret(session, 1);
		press_key(session, 'ี');
		// 'กี' is one cluster, so the caret stays before 'า'
		expect(session.selection).toMatchObject({ anchor_offset: 1, focus_offset: 1 });
	});

	it('types a Thai vowel at the end without losing the keystroke', () => {
		// Measured from the inserted text alone, the caret would land at 2 of
		// 1 and the apply would throw
		const session = create_test_session();
		set_value(session, title_path, text('ก'));
		set_caret(session, 1);
		press_key(session, 'ี');
		expect(title(session).content).toBe('กี');
		expect(session.selection).toMatchObject({ anchor_offset: 1 });
	});

	it('keeps marks after a merging keystroke in place and in bounds', () => {
		const session = create_annotated_session();
		set_value(session, title_path, text('กาข'));
		mark(session, 2, 3);
		set_caret(session, 1);
		press_key(session, 'ี');
		expect(title(session).content).toBe('กีาข');
		// The mark stays on 'ข' (still the third cluster), not shifted past it
		expect(title(session).marks[0]).toMatchObject({ start_offset: 2, end_offset: 3 });
	});

	it('extends a mark ending before a merging mark over the merged cluster', () => {
		const session = create_annotated_session();
		set_value(session, title_path, text('กา'));
		mark(session, 0, 1);
		set_caret(session, 1);
		press_key(session, 'ี');
		expect(title(session).marks[0]).toMatchObject({ start_offset: 0, end_offset: 1 });
	});

	it('undoes LF typed after CR exactly', () => {
		const session = create_test_session();
		set_value(session, description_path, text('a\r'));
		set_caret(session, 2, description_path);
		press_key(session, '\n');
		expect(session.get(description_path).content).toBe('a\r\n');
		expect(current_entry(session).ops[0][0]).toBe('set');
		expect(session.selection).toMatchObject({ anchor_offset: 2 });
		expect_exact_undo_redo(session, description_path, text('a\r'));
	});

	it('undoes deleting a newline in front of a combining mark exactly', () => {
		const session = create_test_session();
		const before = text('a\ńb');
		set_value(session, description_path, before);
		set_caret(session, 2, description_path);
		session.apply(session.tr.delete_selection('backward'));
		expect(session.get(description_path).content).toBe('áb');
		expect(current_entry(session).ops[0][0]).toBe('set');
		expect_exact_undo_redo(session, description_path, before);
	});

	it('records Thai typed keystroke by keystroke as a splice and a set', () => {
		const session = create_test_session();
		set_value(session, title_path, text('ab'));
		set_caret(session, 1);
		press_key(session, 'ก');
		press_key(session, 'ี');
		expect(title(session).content).toBe('aกีb');
		expect(current_entry(session).ops.map((op) => op[0])).toEqual(['splice', 'set']);
		session.undo();
		expect(title(session).content).toBe('ab');
	});

	it('keeps marks on their characters when an ingested splice merges clusters', () => {
		const session = create_annotated_session();
		set_value(session, title_path, text('abcd'));
		const strong = mark(session, 2, 3);
		session.ingest([['splice', title_path, 1, 0, '\u0301']]);
		expect(title(session).content).toBe('a\u0301bcd');
		expect(title(session).marks).toEqual([{ ...strong, start_offset: 2, end_offset: 3 }]);
	});

	it('accepts an ingested merging splice in front of a mark at the end', () => {
		const session = create_annotated_session();
		set_value(session, title_path, text('abcd'));
		const strong = mark(session, 3, 4);
		session.ingest([['splice', title_path, 1, 0, '\u0301']]);
		expect(title(session).marks).toEqual([{ ...strong, start_offset: 3, end_offset: 4 }]);
	});
});

// Text that is complex but keeps its clusters apart is still a splice
describe('splices of complex text that merge nothing', () => {
	const cases = [
		{ name: 'a Thai syllable', before: 'ab', at: 1, insert: 'กี', length: 1 },
		{ name: 'a Devanagari conjunct', before: 'ab', at: 1, insert: 'क्ष', length: 1 },
		{
			name: 'a precomposed letter with a combining mark',
			before: 'ab',
			at: 2,
			insert: 'é',
			length: 1
		},
		{ name: 'a flag', before: 'ab', at: 1, insert: '🇩🇪', length: 1 },
		{ name: 'a flag next to a flag', before: '🇩🇪', at: 1, insert: '🇫🇷', length: 1 }
	];
	for (const { name, before, at, insert, length } of cases) {
		it(`records ${name} as a splice with an exact inverse`, () => {
			const session = create_test_session();
			set_value(session, title_path, text(before));
			set_caret(session, at);
			press_key(session, insert);
			expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], at, 0, insert]]);
			expect(current_entry(session).inverse_ops).toEqual([
				['splice', ['story_1', 'title'], at, length, '']
			]);
			expect(session.selection).toMatchObject({ anchor_offset: at + length });
			expect_exact_undo_redo(session, title_path, text(before));
		});
	}

	it('deletes a whole flag as one splice', () => {
		const session = create_test_session();
		set_value(session, title_path, text('a🇩🇪b'));
		set_caret(session, 2);
		backspace(session);
		expect(title(session).content).toBe('ab');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 1, 1, '']]);
		expect_exact_undo_redo(session, title_path, text('a🇩🇪b'));
	});
});

describe('splice coalescing in history batching', () => {
	it('coalesces consecutive typing into one op, undone in one step', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		press_key(session, 'b');
		press_key(session, 'c');

		expect(title(session).content).toBe('First storyabc');
		expect(session.history.length).toBe(1);
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 11, 0, 'abc']]);
		expect(current_entry(session).inverse_ops).toEqual([
			['splice', ['story_1', 'title'], 11, 3, '']
		]);

		session.undo();
		expect(title(session).content).toBe('First story');
		session.redo();
		expect(title(session).content).toBe('First storyabc');
	});

	it('coalesces complex text with summed grapheme lengths', () => {
		const session = create_test_session();
		set_caret(session, 0);
		press_key(session, '🇩🇪');
		press_key(session, 'กี');
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 0, 0, '🇩🇪กี']]);
		expect(current_entry(session).inverse_ops).toEqual([
			['splice', ['story_1', 'title'], 0, 2, '']
		]);
		session.undo();
		expect(title(session).content).toBe('First story');
	});

	it('never changes earlier arrays, ops or entries', () => {
		const session = create_test_session();
		set_caret(session, 11);
		const first = session.tr.insert_text('a');
		session.apply(first, { batch: true });
		const first_op = first.ops[0];
		const first_inverse_op = first.inverse_ops[0];
		const entry_before = session.history[0];
		const entry_ops = entry_before.ops;
		const entry_inverse_ops = entry_before.inverse_ops;
		press_key(session, 'b');

		expect(first.ops).toEqual([['splice', ['story_1', 'title'], 11, 0, 'a']]);
		expect(first.ops[0]).toBe(first_op);
		expect(first.inverse_ops[0]).toBe(first_inverse_op);
		expect(session.history[0]).not.toBe(entry_before);
		expect(entry_before.ops).toBe(entry_ops);
		expect(entry_before.inverse_ops).toBe(entry_inverse_ops);
		expect(entry_ops).toEqual([['splice', ['story_1', 'title'], 11, 0, 'a']]);
		expect(entry_inverse_ops).toEqual([['splice', ['story_1', 'title'], 11, 1, '']]);
		expect(session.history[0].ops).not.toBe(entry_ops);
	});

	it('delivers each transaction its own ops in change events', () => {
		const session = create_test_session();
		const changes: DocumentChange[] = [];
		session.on_change((change) => changes.push(change));
		set_caret(session, 11);
		press_key(session, 'a');
		press_key(session, 'b');
		expect(changes.map((change) => change.ops)).toEqual([
			[['splice', ['story_1', 'title'], 11, 0, 'a']],
			[['splice', ['story_1', 'title'], 12, 0, 'b']]
		]);
		expect(changes[1].inverse_ops).toEqual([['splice', ['story_1', 'title'], 12, 1, '']]);
	});

	it('does not coalesce non-contiguous insertions', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		set_caret(session, 0);
		press_key(session, 'x');

		expect(title(session).content).toBe('xFirst storya');
		expect(current_entry(session).ops.length).toBe(2);
		session.undo();
		expect(title(session).content).toBe('First story');
	});

	it('does not coalesce across a deletion', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		session.apply(session.tr.delete_selection('backward'), { batch: true });
		press_key(session, 'b');
		expect(current_entry(session).ops).toEqual([
			['splice', ['story_1', 'title'], 11, 0, 'a'],
			['splice', ['story_1', 'title'], 11, 1, ''],
			['splice', ['story_1', 'title'], 11, 0, 'b']
		]);
		session.undo();
		expect(title(session).content).toBe('First story');
	});

	it('does not coalesce into another text property', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		set_caret(session, 0, description_path);
		press_key(session, 'b');
		expect(current_entry(session).ops.length).toBe(2);
	});

	it('does not coalesce a transaction with several ops', () => {
		const session = create_annotated_session();
		session.history = [];
		session.history_index = -1;
		set_caret(session, 11);
		press_key(session, 'a');
		const tr = session.tr;
		tr.insert_text('bc', [{ start_offset: 0, end_offset: 2, node_id: 'pasted_strong' }], [], {
			pasted_strong: { id: 'pasted_strong', type: 'strong' }
		});
		session.apply(tr, { batch: true });
		expect(current_entry(session).ops[0]).toEqual(['splice', ['story_1', 'title'], 11, 0, 'a']);
		expect(current_entry(session).ops.length).toBeGreaterThan(2);
		session.undo();
		expect(title(session)).toEqual(text('First story'));
	});

	it('starts a new op when the batch window was closed', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		session.last_batch_started = undefined;
		press_key(session, 'b');
		expect(session.history.length).toBe(2);
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 12, 0, 'b']]);
	});

	it('starts a new entry when typing after an undo', () => {
		const session = create_test_session();
		set_caret(session, 11);
		press_key(session, 'a');
		press_key(session, 'b');
		session.undo();
		set_caret(session, 11);
		press_key(session, 'c');
		expect(session.history.length).toBe(1);
		expect(current_entry(session).ops).toEqual([['splice', ['story_1', 'title'], 11, 0, 'c']]);
	});
});

describe('insert_text with ranges, when the inserted text merges with its neighbour', () => {
	const strong = { pasted_strong: { id: 'pasted_strong', type: 'strong' } };

	it('restores a range on the clusters it covered, not past them', () => {
		const session = create_annotated_session();
		set_caret(session, 5);
		const tr = session.tr;
		// The acute joins the 't' before it, so 'xy' starts at cluster 5
		tr.insert_text(
			'́xy',
			[{ start_offset: 1, end_offset: 3, node_id: 'pasted_strong' }],
			[],
			strong
		);
		session.apply(tr);
		const result = title(session);
		expect(result.content).toBe('First́xy story');
		expect(result.marks.map((mark) => [mark.start_offset, mark.end_offset])).toEqual([[5, 7]]);
		expect(session.selection).toMatchObject({ anchor_offset: 7, focus_offset: 7 });
	});

	it('drops a range that covered only the merged mark', () => {
		const session = create_annotated_session();
		set_caret(session, 5);
		const tr = session.tr;
		tr.insert_text(
			'́xy',
			[{ start_offset: 0, end_offset: 1, node_id: 'pasted_strong' }],
			[],
			strong
		);
		session.apply(tr);
		expect(title(session).marks).toEqual([]);
	});

	it('still drops a range outside the inserted text', () => {
		const session = create_annotated_session();
		set_caret(session, 5);
		const tr = session.tr;
		tr.insert_text(
			'\u0301xy',
			[{ start_offset: 1, end_offset: 99, node_id: 'pasted_strong' }],
			[],
			strong
		);
		session.apply(tr);
		expect(title(session).marks).toEqual([]);
	});
});
