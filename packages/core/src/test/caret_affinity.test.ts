import { describe, it, expect } from 'vitest';
import { get_caret_mark, get_caret_stops } from '../lib/caret_affinity.js';
import Session from '../lib/Session.js';
import { define_document_schema } from '../lib/doc_utils.js';
import { apply_composition, apply_input } from '../lib/dom_selection.js';
import type { CaretAffinity, TextSelection } from '../lib/types.js';

const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			title: { type: 'text', allow_newlines: false, mark_types: ['emphasis'] }
		}
	},
	emphasis: { kind: 'mark', properties: {} }
});
const path = ['page_1', 'title'];

function caret(offset: number, affinity?: CaretAffinity): TextSelection {
	const selection: TextSelection = {
		type: 'text',
		path,
		anchor_offset: offset,
		focus_offset: offset
	};
	return affinity ? { ...selection, affinity } : selection;
}

const mark = (start_offset: number, end_offset: number, node_id: string) => ({
	start_offset,
	end_offset,
	node_id
});

/** A session whose title is 'abcdef' with the given ranges marked. */
function make_session(...ranges: Array<[number, number]>) {
	const marks = ranges.map(([start, end], index) => mark(start, end, `mark_${index}`));
	const mark_nodes = marks.map(({ node_id }) => [node_id, { id: node_id, type: 'emphasis' }]);
	return new Session(
		schema,
		{
			document_id: 'page_1',
			nodes: {
				page_1: {
					id: 'page_1',
					type: 'page',
					title: { content: 'abcdef', marks, annotations: [] }
				},
				...Object.fromEntries(mark_nodes)
			}
		},
		{}
	);
}

const get_ranges = (session: ReturnType<typeof make_session>) =>
	session
		.get(path)
		.marks.map(({ start_offset, end_offset }: { start_offset: number; end_offset: number }) => [
			start_offset,
			end_offset
		]);

describe('caret stops', () => {
	const marks = [mark(1, 3, 'a'), mark(3, 5, 'b')];

	it('has two stops at a mark edge, three between adjacent marks, one elsewhere', () => {
		expect(get_caret_stops(marks, caret(1)).stops).toEqual([undefined, 'forward']);
		expect(get_caret_stops(marks, caret(3)).stops).toEqual(['backward', undefined, 'forward']);
		expect(get_caret_stops(marks, caret(5)).stops).toEqual(['backward', undefined]);
		expect(get_caret_stops(marks, caret(2)).stops).toEqual([undefined]);
	});

	it('treats an affinity without a matching mark as outside', () => {
		expect(get_caret_stops(marks, caret(5, 'forward')).index).toBe(1);
		expect(get_caret_mark(marks, caret(5, 'forward'))).toBe(undefined);
	});
});

describe('editing with caret affinity', () => {
	function insert(session: ReturnType<typeof make_session>, selection: TextSelection) {
		session.selection = selection;
		session.apply(session.tr.insert_text('XY'));
	}

	it('stays outside of a mark by default', () => {
		const session = make_session([2, 4]);
		insert(session, caret(4));
		expect(get_ranges(session)).toEqual([[2, 4]]);
		insert(session, caret(2));
		expect(get_ranges(session)).toEqual([[4, 6]]);
	});

	it('extends the mark the caret is in, and keeps the caret in it', () => {
		const session = make_session([2, 4]);
		insert(session, caret(4, 'backward'));
		expect(get_ranges(session)).toEqual([[2, 6]]);
		expect(session.selection).toEqual(caret(6, 'backward'));
		insert(session, caret(2, 'forward'));
		expect(get_ranges(session)).toEqual([[2, 8]]);
		session.undo();
		session.undo();
		expect(get_ranges(session)).toEqual([[2, 4]]);
		expect(session.selection).toEqual(caret(4, 'backward'));
	});

	it('extends only the chosen one of two adjacent marks', () => {
		const backward = make_session([0, 2], [2, 4]);
		insert(backward, caret(2, 'backward'));
		expect(get_ranges(backward)).toEqual([
			[0, 4],
			[4, 6]
		]);
		const forward = make_session([0, 2], [2, 4]);
		insert(forward, caret(2, 'forward'));
		expect(get_ranges(forward)).toEqual([
			[0, 2],
			[2, 6]
		]);
		const between = make_session([0, 2], [2, 4]);
		insert(between, caret(2));
		expect(get_ranges(between)).toEqual([
			[0, 2],
			[4, 6]
		]);
	});

	it('keeps the side while deleting, until the mark is gone', () => {
		const session = make_session([2, 4]);
		session.selection = caret(4, 'backward');
		session.apply(session.tr.delete_selection());
		expect(session.selection).toEqual(caret(3, 'backward'));
		session.apply(session.tr.delete_selection());
		expect(get_ranges(session)).toEqual([]);
		insert(session, session.selection as TextSelection);
		expect(get_ranges(session)).toEqual([]);
	});

	it('reports the mark as active only when the caret is inside', () => {
		const session = make_session([2, 4]);
		session.selection = caret(4);
		expect(session.active_mark).toBe(null);
		session.selection = caret(4, 'backward');
		expect(session.active_mark?.node_id).toBe('mark_0');
	});
});

describe('native input with caret affinity', () => {
	/** A focused canvas rendering 'abcdef' as a single text node. */
	function make_canvas() {
		const canvas_el = document.createElement('div');
		canvas_el.contentEditable = 'true';
		canvas_el.innerHTML = '<div data-type="text" data-path="page_1__title">abcdef</div>';
		document.body.append(canvas_el);
		canvas_el.focus();
		const text = canvas_el.firstChild!.firstChild!;
		const place_caret = (offset: number) => window.getSelection()!.collapse(text, offset);
		const input = (inputType: string, start: number, end: number, data: string | null = null) => {
			const range = new StaticRange({
				startContainer: text,
				startOffset: start,
				endContainer: text,
				endOffset: end
			});
			const event = new InputEvent('beforeinput', { inputType, data, targetRanges: [range] });
			return event;
		};
		return { canvas_el, place_caret, input };
	}

	it('keeps a replaced word (autocorrect) and a word deletion inside the mark', () => {
		const { canvas_el, input } = make_canvas();
		const session = make_session([1, 5]);
		session.selection = caret(5, 'backward');
		apply_input(session, input('insertReplacementText', 3, 5, 'XYZ'), canvas_el);
		expect(session.get(path).content).toBe('abcXYZf');
		expect(get_ranges(session)).toEqual([[1, 6]]);
		expect(session.selection).toEqual(caret(6, 'backward'));

		const other = make_session([1, 5]);
		other.selection = caret(5, 'backward');
		apply_input(other, input('deleteWordBackward', 3, 5), canvas_el);
		expect(other.selection).toEqual(caret(3, 'backward'));
		canvas_el.remove();
	});

	it('keeps typed text outside of the mark when the caret is outside', () => {
		const { canvas_el, input } = make_canvas();
		const session = make_session([1, 5]);
		session.selection = caret(5);
		apply_input(session, input('insertText', 5, 5, 'X'), canvas_el);
		expect(get_ranges(session)).toEqual([[1, 5]]);
		canvas_el.remove();
	});

	it('extends the mark with a composition and keeps the caret inside', () => {
		const { canvas_el, place_caret } = make_canvas();
		const session = make_session([1, 5]);
		session.selection = caret(5, 'backward');
		// The browser put the caret after the composed character
		place_caret(6);
		apply_composition(session, canvas_el, caret(5), 'à');
		expect(get_ranges(session)).toEqual([[1, 6]]);
		expect(session.selection).toEqual(caret(6, 'backward'));
		canvas_el.remove();
	});
});
