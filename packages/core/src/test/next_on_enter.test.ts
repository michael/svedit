import { describe, it, expect } from 'vitest';
import Session from '../lib/Session.js';
import { define_document_schema } from '../lib/doc_utils.js';
import { break_text_node } from '../lib/transforms.js';
import {
	backspace_to_default,
	next_on_enter,
	resolve_next_on_enter
} from '../lib/next_on_enter.js';
import type { DocumentNode, Selection } from '../lib/types.js';

const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['paragraph', 'heading', 'list_item', 'accordion_item', 'card', 'divider'],
				default_node_type: 'paragraph'
			}
		}
	},
	paragraph: {
		kind: 'text',
		properties: { content: { type: 'text', allow_newlines: true, mark_types: ['link'] } }
	},
	heading: { kind: 'text', properties: { content: { type: 'text', allow_newlines: false } } },
	list_item: {
		kind: 'text',
		properties: { content: { type: 'text', allow_newlines: false, mark_types: ['link'] } }
	},
	link: { kind: 'mark', properties: { href: { type: 'string' } } },
	divider: { kind: 'block', properties: {} },
	card: {
		kind: 'block',
		properties: {
			title: { type: 'text', allow_newlines: false },
			description: { type: 'text', allow_newlines: true }
		}
	},
	accordion_item: {
		kind: 'block',
		properties: {
			question: { type: 'text', allow_newlines: false },
			answer: {
				type: 'node_array',
				node_types: ['paragraph', 'divider'],
				default_node_type: 'paragraph'
			}
		}
	}
});

const next_on_enter_map = {
	heading: 'paragraph',
	list_item: 'list_item',
	accordion_item: 'accordion_item'
};

const text = (content: string) => ({ content, marks: [], annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

function create_session(
	body: DocumentNode[],
	extra: DocumentNode[] = [],
	map: Record<string, string> | null = next_on_enter_map,
	inserters: Record<string, unknown> = {}
) {
	let counter = 0;
	const nodes: Record<string, DocumentNode> = {
		page_1: { id: 'page_1', type: 'page', body: array(body.map((node) => node.id)) }
	};
	for (const node of [...body, ...extra]) nodes[node.id] = node;
	return new Session(
		schema,
		{ document_id: 'page_1', nodes },
		{ generate_id: () => `new_${++counter}`, inserters, ...(map ? { next_on_enter: map } : {}) }
	);
}

const caret = (path: (string | number)[], offset: number): Selection => ({
	type: 'text',
	path,
	anchor_offset: offset,
	focus_offset: offset
});

type TestSession = ReturnType<typeof create_session>;

function enter(session: TestSession) {
	const tr = session.tr;
	expect(next_on_enter(tr)).toBe(true);
	session.apply(tr);
}

function backspace(session: TestSession) {
	session.apply(session.tr.delete_selection());
}

const body_of = (session: TestSession) =>
	session.get(['page_1', 'body']).nodes.map((id: string) => {
		const node = session.get([id]);
		return [node.type, (node.content ?? node.question).content];
	});

describe('next_on_enter', () => {
	it('starts a paragraph after a heading', () => {
		const session = create_session([{ id: 'h', type: 'heading', content: text('Title') }]);
		session.selection = caret(['page_1', 'body', 0, 'content'], 5);
		enter(session);
		expect(body_of(session)).toEqual([
			['heading', 'Title'],
			['paragraph', '']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('moves the rest of a heading into a paragraph, never a second heading', () => {
		const session = create_session([{ id: 'h', type: 'heading', content: text('Title text') }]);
		session.selection = caret(['page_1', 'body', 0, 'content'], 5);
		enter(session);
		expect(body_of(session)).toEqual([
			['heading', 'Title'],
			['paragraph', ' text']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('puts the new node before a filled node when the caret is at its start', () => {
		const session = create_session([{ id: 'h', type: 'heading', content: text('Title') }]);
		session.selection = caret(['page_1', 'body', 0, 'content'], 0);
		enter(session);
		expect(body_of(session)).toEqual([
			['paragraph', ''],
			['heading', 'Title']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('continues a list, and a second Enter in the empty item leaves it', () => {
		const session = create_session([{ id: 'l', type: 'list_item', content: text('One') }]);
		session.selection = caret(['page_1', 'body', 0, 'content'], 3);
		enter(session);
		expect(body_of(session)).toEqual([
			['list_item', 'One'],
			['list_item', '']
		]);
		enter(session);
		expect(body_of(session)).toEqual([
			['list_item', 'One'],
			['paragraph', '']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
		// Each step is its own undo step
		session.undo();
		expect(body_of(session)).toEqual([
			['list_item', 'One'],
			['list_item', '']
		]);
	});

	it('splits a list item into two list items', () => {
		const session = create_session([{ id: 'l', type: 'list_item', content: text('OneTwo') }]);
		session.selection = caret(['page_1', 'body', 0, 'content'], 3);
		enter(session);
		expect(body_of(session)).toEqual([
			['list_item', 'One'],
			['list_item', 'Two']
		]);
	});

	it('replaces a selection before it splits', () => {
		const session = create_session([{ id: 'l', type: 'list_item', content: text('One and two') }]);
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 3,
			focus_offset: 8
		};
		enter(session);
		expect(body_of(session)).toEqual([
			['list_item', 'One'],
			['list_item', 'two']
		]);
	});

	it('starts another accordion item at the end of a question', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p']) }],
			[{ id: 'p', type: 'paragraph', content: text('Because.') }]
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 4);
		enter(session);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['accordion_item', '']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'question'], 0));
	});

	it('moves the empty last line of an answer out, after the item', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p', 'e']) }],
			[
				{ id: 'p', type: 'paragraph', content: text('Because.') },
				{ id: 'e', type: 'paragraph', content: text('') }
			]
		);
		session.selection = caret(['page_1', 'body', 0, 'answer', 1, 'content'], 0);
		enter(session);
		expect(session.get(['page_1', 'body', 0, 'answer']).nodes).toEqual(['p']);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['paragraph', '']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('continues at the gap after a listed node, as at its end', () => {
		const session = create_session([
			{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array([]) },
			{ id: 'x', type: 'paragraph', content: text('Plain') }
		]);
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 1
		};
		enter(session);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['accordion_item', ''],
			['paragraph', 'Plain']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'question'], 0));
		// After a node that is not listed, Enter keeps its other meaning
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 3,
			focus_offset: 3
		};
		expect(resolve_next_on_enter(session)).toBeNull();
	});

	it('leaves Enter alone where the map does not apply', () => {
		const session = create_session(
			[
				{ id: 'x', type: 'paragraph', content: text('Plain') },
				{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['e', 'p']) }
			],
			[
				{ id: 'e', type: 'paragraph', content: text('') },
				{ id: 'p', type: 'paragraph', content: text('Because.') }
			]
		);
		// A type not in the map
		session.selection = caret(['page_1', 'body', 0, 'content'], 5);
		expect(resolve_next_on_enter(session)).toBeNull();
		// An empty answer line that is not the last one
		session.selection = caret(['page_1', 'body', 1, 'answer', 0, 'content'], 0);
		expect(resolve_next_on_enter(session)).toBeNull();
		// No map at all
		const plain = create_session([{ id: 'l', type: 'list_item', content: text('One') }], [], null);
		plain.selection = caret(['page_1', 'body', 0, 'content'], 3);
		expect(resolve_next_on_enter(plain)).toBeNull();
	});
});

describe('Backspace at the start of a continuing node', () => {
	it('turns a list item into a paragraph and keeps its text', () => {
		const session = create_session([
			{ id: 'x', type: 'paragraph', content: text('Before') },
			{ id: 'l', type: 'list_item', content: text('One') }
		]);
		session.selection = caret(['page_1', 'body', 1, 'content'], 0);
		backspace(session);
		expect(body_of(session)).toEqual([
			['paragraph', 'Before'],
			['paragraph', 'One']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
		// Then Backspace joins as usual
		backspace(session);
		expect(body_of(session)).toEqual([['paragraph', 'BeforeOne']]);
	});

	it('keeps the answer of an accordion item, after the new paragraph', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p', 'e']) }],
			[
				{ id: 'p', type: 'paragraph', content: text('Because.') },
				{ id: 'e', type: 'paragraph', content: text('') }
			]
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 0);
		backspace(session);
		expect(body_of(session)).toEqual([
			['paragraph', 'Why?'],
			['paragraph', 'Because.']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'content'], 0));
	});

	it('does not convert a node with text in another field, which would be lost', () => {
		const session = create_session(
			[{ id: 'c', type: 'card', title: text('Buy'), description: text('milk') }],
			[],
			{ card: 'card' }
		);
		session.selection = caret(['page_1', 'body', 0, 'title'], 0);
		expect(backspace_to_default(session.tr)).toBe(false);
		backspace(session);
		expect(session.get(['c'])).toMatchObject({ type: 'card', description: text('milk') });
	});

	it('leaves a heading to the usual join: it does not continue', () => {
		const session = create_session([
			{ id: 'x', type: 'paragraph', content: text('Before') },
			{ id: 'h', type: 'heading', content: text('Title') }
		]);
		session.selection = caret(['page_1', 'body', 1, 'content'], 0);
		backspace(session);
		expect(body_of(session)).toEqual([['paragraph', 'BeforeTitle']]);
	});

	it('keeps a link on the text it turns into a paragraph', () => {
		const session = create_session(
			[
				{
					id: 'l',
					type: 'list_item',
					content: {
						content: 'One',
						marks: [{ start_offset: 0, end_offset: 3, node_id: 'lk' }],
						annotations: []
					}
				}
			],
			[{ id: 'lk', type: 'link', href: 'https://example.com' }]
		);
		session.selection = caret(['page_1', 'body', 0, 'content'], 0);
		backspace(session);
		const paragraph = session.get(['page_1', 'body', 0]);
		expect(paragraph.type).toBe('paragraph');
		expect(paragraph.content.marks).toEqual([{ start_offset: 0, end_offset: 3, node_id: 'lk' }]);
		expect(session.get(['lk']).href).toBe('https://example.com');
	});
});

describe('a refused insert', () => {
	it('leaves the transaction as it was', () => {
		const refuse = () => false;
		const session = create_session(
			[
				{ id: 'l', type: 'list_item', content: text('OneTwo') },
				{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p']) }
			],
			[{ id: 'p', type: 'paragraph', content: text('Because.') }],
			next_on_enter_map,
			{ list_item: refuse, paragraph: refuse }
		);
		for (const selection of [
			caret(['page_1', 'body', 0, 'content'], 3),
			caret(['page_1', 'body', 0, 'content'], 0),
			caret(['page_1', 'body', 1, 'question'], 0)
		]) {
			session.selection = selection;
			const tr = session.tr;
			const doc_before = tr.doc;
			const refused =
				selection.path.at(-1) === 'question' ? !backspace_to_default(tr) : !next_on_enter(tr);
			expect(refused).toBe(true);
			expect(tr.ops).toEqual([]);
			expect(tr.doc).toBe(doc_before);
			expect(tr.selection).toEqual(selection);
		}
	});
});

describe('break_text_node at the start of a text', () => {
	it('opens the default node before a heading and keeps the heading', () => {
		const session = create_session(
			[{ id: 'h', type: 'heading', content: text('Title') }],
			[],
			null
		);
		session.selection = caret(['page_1', 'body', 0, 'content'], 0);
		const tr = session.tr;
		expect(break_text_node(tr)).toBe(true);
		session.apply(tr);
		expect(body_of(session)).toEqual([
			['paragraph', ''],
			['heading', 'Title']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});
});

describe('field keys', () => {
	const map = {
		...next_on_enter_map,
		'accordion_item.question': 'answer',
		'card.title': 'description'
	};

	it('moves from a question into the empty first line of its answer', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['e']) }],
			[{ id: 'e', type: 'paragraph', content: text('') }],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 4);
		enter(session);
		expect(session.get(['a']).answer.nodes).toEqual(['e']);
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'answer', 0, 'content'], 0));
	});

	it('opens a new first line when the answer already starts with text', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p']) }],
			[{ id: 'p', type: 'paragraph', content: text('Because.') }],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 4);
		enter(session);
		expect(session.get(['a']).answer.nodes).toEqual(['new_1', 'p']);
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'answer', 0, 'content'], 0));
	});

	it('opens a new first line when the empty first line has no text', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['d']) }],
			[{ id: 'd', type: 'divider' }],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 4);
		enter(session);
		expect(session.get(['a']).answer.nodes).toEqual(['new_1', 'd']);
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'answer', 0, 'content'], 0));
	});

	it('moves from a title to the start of a text field', () => {
		const session = create_session(
			[{ id: 'c', type: 'card', title: text('Card'), description: text('Body') }],
			[],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'title'], 4);
		enter(session);
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'description'], 0));
	});

	it('splits as before in the middle of the field', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('WhyNot'), answer: array([]) }],
			[],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'question'], 3);
		enter(session);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why'],
			['accordion_item', 'Not']
		]);
	});

	it('leaves the answer for the next item from its empty last line', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['p', 'e']) }],
			[
				{ id: 'p', type: 'paragraph', content: text('Because.') },
				{ id: 'e', type: 'paragraph', content: text('') }
			],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'answer', 1, 'content'], 0);
		enter(session);
		expect(session.get(['a']).answer.nodes).toEqual(['p']);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['accordion_item', '']
		]);
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'question'], 0));
		// Enter again in the empty item gives a paragraph
		enter(session);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['paragraph', '']
		]);
	});

	it('keeps the only line of an answer when it leaves for the next item', () => {
		const session = create_session(
			[{ id: 'a', type: 'accordion_item', question: text('Why?'), answer: array(['e']) }],
			[{ id: 'e', type: 'paragraph', content: text('') }],
			map
		);
		session.selection = caret(['page_1', 'body', 0, 'answer', 0, 'content'], 0);
		enter(session);
		expect(session.get(['a']).answer.nodes).toEqual(['e']);
		expect(body_of(session)).toEqual([
			['accordion_item', 'Why?'],
			['accordion_item', '']
		]);
	});
});
