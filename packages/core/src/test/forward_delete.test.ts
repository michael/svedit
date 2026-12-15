import { describe, expect, it } from 'vitest';
import Session from '../lib/Session.js';
import { define_document_schema } from '../lib/doc_utils.js';
import type { Selection } from '../lib/types.js';

// Forward Delete at the end of a text joins the next text node into the
// current one. The join needs a text node on both sides, so a story's
// title followed by a paragraph has nothing to join.
const schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: { type: 'node_array', node_types: ['story', 'paragraph'] }
		}
	},
	story: { kind: 'block', properties: { title: { type: 'text', allow_newlines: false } } },
	paragraph: { kind: 'text', properties: { content: { type: 'text', allow_newlines: true } } }
});

const text = (content: string) => ({ content, marks: [], annotations: [] });

function fixture() {
	return new Session(
		schema,
		{
			document_id: 'page',
			nodes: {
				page: {
					id: 'page',
					type: 'page',
					body: { nodes: ['story', 'one', 'two'], marks: [], annotations: [] }
				},
				story: { id: 'story', type: 'story', title: text('Title') },
				one: { id: 'one', type: 'paragraph', content: text('One') },
				two: { id: 'two', type: 'paragraph', content: text('Two') }
			}
		},
		{}
	);
}

function text_caret(path: (string | number)[], offset: number): Selection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

describe('forward delete at the end of a text', () => {
	it('joins the next text node into the current one', () => {
		const session = fixture();
		session.selection = text_caret(['page', 'body', 1, 'content'], 3);
		session.apply(session.tr.delete_selection('forward'));
		expect(session.get(['page', 'body']).nodes).toEqual(['story', 'one']);
		expect(session.get(['page', 'body', 1, 'content']).content).toBe('OneTwo');
		expect(session.get('two')).toBeUndefined();
		expect(session.selection).toEqual(text_caret(['page', 'body', 1, 'content'], 3));
	});

	it('changes nothing and keeps the caret when the current node is not a text node', () => {
		const session = fixture();
		const selection = text_caret(['page', 'body', 0, 'title'], 5);
		session.selection = selection;
		const tr = session.tr;
		tr.delete_selection('forward');
		expect(tr.ops).toEqual([]);
		expect(tr.selection).toEqual(selection);
		session.apply(tr);
		expect(session.get(['page', 'body']).nodes).toEqual(['story', 'one', 'two']);
		expect(session.get(['page', 'body', 1, 'content']).content).toBe('One');
		expect(session.selection).toEqual(selection);
	});
});
