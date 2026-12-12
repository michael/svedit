import { describe, it, expect, vi } from 'vitest';
import Session from '../lib/Session.js';
import {
	define_document_schema,
	fill_document_defaults,
	is_node_type_insertable
} from '../lib/doc_utils.js';
import {
	exit_break,
	insert_default_node_before,
	get_exit_break_caret,
	get_node_insert_caret_before,
	type_into_new_node
} from '../lib/transforms.js';
import {
	BreakTextNodeCommand,
	ExitBreakCommand,
	InsertDefaultNodeBeforeCommand,
	InsertDefaultNodeCommand,
	SelectParentCommand
} from '../lib/Command.js';
import create_test_session from './create_test_session.js';
import type { Selection } from '../lib/types.js';

// Cmd/Ctrl+Enter (exit_break) inserts after the outermost node array entry on
// the selection path; Cmd/Ctrl+Shift+Enter (insert_default_node_before)
// inserts before the innermost one, for text selections only.

const text = (content: string) => ({ content, marks: [], annotations: [] });

/** The test session (body: story_1, story_1, list_1) with a paragraph and a heading in front. */
function session_with_text_nodes() {
	const session = create_test_session();
	const tr = session.tr;
	tr.create({ id: 'paragraph_1', type: 'paragraph', content: text('Hello world') });
	tr.create({ id: 'heading_1', type: 'heading_1', content: text('Title') });
	const body = session.get(['page_1', 'body']);
	tr.set(['page_1', 'body'], { ...body, nodes: ['paragraph_1', 'heading_1', ...body.nodes] });
	session.apply(tr);
	// Body: paragraph_1, heading_1, story_1, story_1, list_1
	return session;
}

function caret(path: Selection['path'], offset = 0): Selection {
	return { type: 'text', path, anchor_offset: offset, focus_offset: offset };
}

function node_caret(path: Selection['path'], offset: number): Selection {
	return { type: 'node', path, anchor_offset: offset, focus_offset: offset };
}

function body_types(session: Session<any>) {
	return session.get(['page_1', 'body']).nodes.map((id: string) => session.get(id).type as string);
}

function commands(session: Session<any>, editable = true) {
	return {
		exit: new ExitBreakCommand({ session, editable }),
		before: new InsertDefaultNodeBeforeCommand({ session, editable })
	};
}

/** Assert that the transform refuses and leaves the transaction untouched. */
function expect_refused(session: Session<any>, transform: typeof exit_break) {
	const tr = session.tr;
	const selection_before = tr.selection;
	expect(transform(tr)).toBe(false);
	expect(tr.ops).toEqual([]);
	expect(tr.selection).toEqual(selection_before);
}

// A body of sections that nest: outermost and innermost entries differ
const nested_schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['paragraph', 'section'],
				default_node_type: 'paragraph'
			}
		}
	},
	section: {
		kind: 'block',
		properties: {
			author: { type: 'node', node_types: ['person'] },
			children: {
				type: 'node_array',
				node_types: ['paragraph', 'section'],
				default_node_type: 'paragraph'
			}
		}
	},
	person: { kind: 'block', properties: { name: { type: 'text', allow_newlines: false } } },
	paragraph: { kind: 'text', properties: { content: { type: 'text', allow_newlines: true } } }
});

function nested_session() {
	let id = 0;
	return new Session(
		nested_schema,
		fill_document_defaults(
			{
				document_id: 'page',
				nodes: {
					page: {
						id: 'page',
						type: 'page',
						body: { nodes: ['outer'], marks: [], annotations: [] }
					},
					outer: {
						id: 'outer',
						type: 'section',
						author: 'person',
						children: { nodes: ['inner'], marks: [], annotations: [] }
					},
					inner: {
						id: 'inner',
						type: 'section',
						author: 'person',
						children: { nodes: ['leaf'], marks: [], annotations: [] }
					},
					person: { id: 'person', type: 'person', name: text('Ada') },
					leaf: { id: 'leaf', type: 'paragraph', content: text('Deep') }
				}
			},
			nested_schema
		),
		{ generate_id: () => `new_${++id}` }
	);
}

describe('exit_break', () => {
	it('leaves a list item with a paragraph after the list', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 2, 'list_items', 0, 'content'], 3);
		expect(commands(session).exit.is_enabled()).toBe(true);
		commands(session).exit.execute();
		const body = session.get(['page_1', 'body']).nodes;
		expect(body.length).toBe(4);
		expect(session.get(body[3]).type).toBe('paragraph');
		expect(session.selection).toEqual(caret(['page_1', 'body', 3, 'content'], 0));
		expect(session.get(['list_1', 'list_items']).nodes).toEqual(['list_item_1', 'list_item_2']);
		expect(session.get(['list_item_1', 'content']).content).toBe('first list item');
	});

	it('leaves a story title with a paragraph after the story', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 0, 'title'], 2);
		commands(session).exit.execute();
		expect(body_types(session)).toEqual(['story', 'paragraph', 'story', 'list']);
		expect(session.get(['story_1', 'title']).content).toBe('First story');
	});

	it('leaves a story button by the path index, not the shared node id', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 1, 'buttons', 0, 'content'], 1);
		commands(session).exit.execute();
		expect(body_types(session)).toEqual(['story', 'story', 'paragraph', 'list']);
		expect(session.get(['story_1', 'buttons']).nodes).toEqual(['button_1']);
	});

	it('acts on node carets, node ranges and property selections inside a block', () => {
		const selections: Selection[] = [
			node_caret(['page_1', 'body', 0, 'buttons'], 1),
			{ type: 'node', path: ['page_1', 'body', 0, 'buttons'], anchor_offset: 0, focus_offset: 1 },
			{ type: 'property', path: ['page_1', 'body', 0, 'image'] }
		];
		for (const selection of selections) {
			const session = create_test_session();
			session.selection = selection;
			expect(commands(session).exit.is_enabled()).toBe(true);
			commands(session).exit.execute();
			expect(body_types(session)).toEqual(['story', 'paragraph', 'story', 'list']);
			expect(session.get(['story_1', 'buttons']).nodes).toEqual(['button_1']);
		}
	});

	it('adds a paragraph after a top-level paragraph without splitting or deleting its text', () => {
		const session = session_with_text_nodes();
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 2,
			focus_offset: 7
		};
		commands(session).exit.execute();
		const body = session.get(['page_1', 'body']).nodes;
		expect(body[0]).toBe('paragraph_1');
		expect(session.get(body[1]).type).toBe('paragraph');
		expect(session.get(['paragraph_1', 'content']).content).toBe('Hello world');
		expect(session.selection).toEqual(caret(['page_1', 'body', 1, 'content'], 0));
	});

	it('is disabled at the top level and on a node-rooted text', () => {
		const selections: Selection[] = [
			node_caret(['page_1', 'body'], 1),
			{ type: 'node', path: ['page_1', 'body'], anchor_offset: 0, focus_offset: 2 },
			caret(['story_1', 'title'], 0)
		];
		for (const selection of selections) {
			const session = create_test_session();
			session.selection = selection;
			expect(commands(session).exit.is_enabled()).toBe(false);
			expect(get_exit_break_caret(session, selection)).toBeNull();
			expect_refused(session, exit_break);
		}
	});

	it('is disabled when not editable', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 0, 'title'], 0);
		expect(commands(session, false).exit.is_enabled()).toBe(false);
	});

	it('warns and returns false without throwing when the array has no default node type', () => {
		const session = create_test_session();
		session.schema = structuredClone(session.schema);
		delete (session.schema as any).page.properties.body.default_node_type;
		session.selection = caret(['page_1', 'body', 0, 'title'], 0);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			expect(commands(session).exit.is_enabled()).toBe(false);
			expect_refused(session, exit_break);
			expect(warn).toHaveBeenCalled();
		} finally {
			warn.mockRestore();
		}
	});

	it('refuses on a full array: disabled, no change, selection unchanged', () => {
		const session = create_test_session();
		session.schema = structuredClone(session.schema);
		(session.schema as any).page.properties.body.max_items = 3;
		const selection = caret(['page_1', 'body', 2, 'list_items', 0, 'content'], 3);
		session.selection = selection;
		expect(commands(session).exit.is_enabled()).toBe(false);
		expect_refused(session, exit_break);
		commands(session).exit.execute();
		expect(session.get(['page_1', 'body']).nodes.length).toBe(3);
		expect(session.selection).toEqual(selection);
	});

	it('leaves the selection unchanged when the inserter refuses', () => {
		const session = create_test_session();
		session.config = { ...session.config, inserters: { paragraph: () => false } };
		const selection = caret(['page_1', 'body', 0, 'title'], 0);
		session.selection = selection;
		const tr = session.tr;
		expect(exit_break(tr)).toBe(false);
		expect(tr.selection).toEqual(selection);
	});

	it('is one undo step that restores the document and the caret', () => {
		const session = create_test_session();
		const selection = caret(['page_1', 'body', 0, 'title'], 4);
		session.selection = selection;
		const doc_before = JSON.stringify(session.doc);
		commands(session).exit.execute();
		session.undo();
		expect(JSON.stringify(session.doc)).toBe(doc_before);
		expect(session.selection).toEqual(selection);
		expect(session.can_undo).toBe(false);
	});

	it('exits to the outermost array, through single-node references', () => {
		const session = nested_session();
		const deep = caret(['page', 'body', 0, 'children', 0, 'children', 0, 'content'], 2);
		expect(get_exit_break_caret(session, deep)).toEqual(node_caret(['page', 'body'], 1));
		const name = caret(['page', 'body', 0, 'children', 0, 'author', 'name'], 1);
		expect(get_exit_break_caret(session, name)).toEqual(node_caret(['page', 'body'], 1));
		session.selection = deep;
		commands(session).exit.execute();
		expect(session.get(['page', 'body']).nodes).toEqual(['outer', 'new_1']);
		expect(session.get(['inner', 'children']).nodes).toEqual(['leaf']);
	});
});

describe('insert_default_node_before', () => {
	it('inserts a paragraph before a paragraph, keeping its content and identity', () => {
		const session = session_with_text_nodes();
		const selection = caret(['page_1', 'body', 0, 'content'], 3);
		session.selection = selection;
		const doc_before = JSON.stringify(session.doc);
		expect(commands(session).before.is_enabled()).toBe(true);
		commands(session).before.execute();
		const body = session.get(['page_1', 'body']).nodes;
		expect(session.get(body[0]).type).toBe('paragraph');
		expect(session.get([body[0], 'content']).content).toBe('');
		expect(body[1]).toBe('paragraph_1');
		expect(session.get(['paragraph_1', 'content']).content).toBe('Hello world');
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'content'], 0));
		session.undo();
		expect(JSON.stringify(session.doc)).toBe(doc_before);
		expect(session.selection).toEqual(selection);
	});

	it('keeps a heading a heading and inserts the array default type', () => {
		const session = session_with_text_nodes();
		session.selection = caret(['page_1', 'body', 1, 'content'], 0);
		commands(session).before.execute();
		expect(body_types(session).slice(0, 3)).toEqual(['paragraph', 'paragraph', 'heading_1']);
		expect(session.get(['heading_1', 'content']).content).toBe('Title');
	});

	it('keeps the text of a non-collapsed text selection', () => {
		const session = session_with_text_nodes();
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 5
		};
		commands(session).before.execute();
		expect(session.get(['paragraph_1', 'content']).content).toBe('Hello world');
		expect(session.get(['page_1', 'body']).nodes[1]).toBe('paragraph_1');
	});

	it('inserts a list item before a list item', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 2, 'list_items', 1, 'content'], 4);
		commands(session).before.execute();
		const items = session.get(['list_1', 'list_items']).nodes;
		expect(items.length).toBe(3);
		expect(items[0]).toBe('list_item_1');
		expect(session.get(items[1]).type).toBe('list_item');
		expect(items[2]).toBe('list_item_2');
	});

	it('inserts a button before a button of a shared story', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 0, 'buttons', 0, 'content'], 0);
		commands(session).before.execute();
		const buttons = session.get(['story_1', 'buttons']).nodes;
		expect(buttons.length).toBe(2);
		expect(buttons[1]).toBe('button_1');
		expect(session.get(['page_1', 'body', 1, 'buttons']).nodes).toEqual(buttons);
	});

	it('inserts a paragraph before the story whose title holds the caret', () => {
		const session = create_test_session();
		session.selection = caret(['page_1', 'body', 0, 'title'], 3);
		commands(session).before.execute();
		expect(body_types(session)).toEqual(['paragraph', 'story', 'story', 'list']);
		expect(session.get(['story_1', 'title']).content).toBe('First story');
	});

	it('inserts before the node that holds a single node property', () => {
		const session = nested_session();
		const name = caret(['page', 'body', 0, 'children', 0, 'author', 'name'], 1);
		expect(get_node_insert_caret_before(session, name)).toEqual(
			node_caret(['page', 'body', 0, 'children'], 0)
		);
		session.selection = name;
		expect(commands(session).before.is_enabled()).toBe(true);
		commands(session).before.execute();
		expect(session.get(['outer', 'children']).nodes).toEqual(['new_1', 'inner']);
		expect(session.get(['person', 'name']).content).toBe('Ada');
	});

	it('is disabled outside node arrays and for non-text selections', () => {
		const top_level = session_with_text_nodes();
		const tr = top_level.tr;
		tr.create({ id: 'loose', type: 'paragraph', content: text('Loose') });
		top_level.apply(tr);
		const cases: [Session<any>, Selection][] = [
			[top_level, caret(['loose', 'content'], 0)],
			[create_test_session(), node_caret(['page_1', 'body'], 1)],
			[create_test_session(), node_caret(['page_1', 'body', 0, 'buttons'], 1)],
			[
				create_test_session(),
				{ type: 'node', path: ['page_1', 'body'], anchor_offset: 0, focus_offset: 1 }
			],
			[create_test_session(), { type: 'property', path: ['page_1', 'body', 0, 'image'] }]
		];
		for (const [session, selection] of cases) {
			session.selection = selection;
			expect(commands(session).before.is_enabled()).toBe(false);
			expect(() => expect_refused(session, insert_default_node_before)).not.toThrow();
		}
	});

	it('is disabled when not editable', () => {
		const session = session_with_text_nodes();
		session.selection = caret(['page_1', 'body', 0, 'content'], 0);
		expect(commands(session, false).before.is_enabled()).toBe(false);
	});

	it('warns and returns false without throwing when the array has no default node type', () => {
		const session = session_with_text_nodes();
		session.schema = structuredClone(session.schema);
		delete (session.schema as any).page.properties.body.default_node_type;
		session.selection = caret(['page_1', 'body', 0, 'content'], 0);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			expect(commands(session).before.is_enabled()).toBe(false);
			expect_refused(session, insert_default_node_before);
			expect(warn).toHaveBeenCalled();
		} finally {
			warn.mockRestore();
		}
	});

	it('refuses on a full array: disabled, no change, selection unchanged', () => {
		const session = create_test_session();
		session.schema = structuredClone(session.schema);
		(session.schema as any).story.properties.buttons.max_items = 1;
		const selection = caret(['page_1', 'body', 0, 'buttons', 0, 'content'], 2);
		session.selection = selection;
		expect(commands(session).before.is_enabled()).toBe(false);
		expect_refused(session, insert_default_node_before);
		commands(session).before.execute();
		expect(session.get(['story_1', 'buttons']).nodes).toEqual(['button_1']);
		expect(session.selection).toEqual(selection);
	});
});

describe('insertion commands with a default type that cannot be built', () => {
	// A section needs an author, which schema defaults can't provide, so
	// without an inserter no command may offer to insert one
	function session_defaulting_to_sections() {
		const session = nested_session();
		session.schema = structuredClone(session.schema);
		(session.schema as any).page.properties.body.default_node_type = 'section';
		(session.schema as any).section.properties.children.default_node_type = 'section';
		return session;
	}

	it('disables every insertion command instead of throwing or swallowing the key', () => {
		const session = session_defaulting_to_sections();
		expect(is_node_type_insertable(session.schema, session.config, 'section')).toBe(false);
		session.selection = caret(['page', 'body', 0, 'children', 0, 'children', 0, 'content'], 2);
		const context = { session, editable: true };
		expect(new ExitBreakCommand(context).is_enabled()).toBe(false);
		expect(new InsertDefaultNodeBeforeCommand(context).is_enabled()).toBe(false);
		expect(new BreakTextNodeCommand(context).is_enabled()).toBe(false);
		session.selection = node_caret(['page', 'body'], 1);
		expect(new InsertDefaultNodeCommand(context).is_enabled()).toBe(false);
	});

	it('enables them again once an inserter can build the type', () => {
		const session = session_defaulting_to_sections();
		session.config = { ...session.config, inserters: { section: () => false } };
		session.selection = caret(['page', 'body', 0, 'children', 0, 'children', 0, 'content'], 2);
		const context = { session, editable: true };
		expect(new ExitBreakCommand(context).is_enabled()).toBe(true);
		expect(new InsertDefaultNodeBeforeCommand(context).is_enabled()).toBe(true);
		expect(new BreakTextNodeCommand(context).is_enabled()).toBe(true);
		session.selection = node_caret(['page', 'body'], 1);
		expect(new InsertDefaultNodeCommand(context).is_enabled()).toBe(true);
	});

	it('applies nothing when an inserter refuses a default node', () => {
		const session = session_defaulting_to_sections();
		// The inserter moves the selection, then refuses
		const inserter = (tr: any) => {
			tr.selection = node_caret(['page', 'body'], 0);
			return false;
		};
		session.config = { ...session.config, inserters: { section: inserter } };
		const selection = node_caret(['page', 'body'], 1);
		session.selection = selection;
		new InsertDefaultNodeCommand({ session, editable: true }).execute();
		expect(session.selection).toEqual(selection);
	});
});

describe('type_into_new_node', () => {
	it('inserts a text node of the default type and puts the caret at its start', () => {
		const session = create_test_session();
		session.selection = node_caret(['page_1', 'body'], 0);
		const tr = session.tr;
		expect(type_into_new_node(tr)).toBe(true);
		session.apply(tr.insert_text('A'));
		expect(session.get(['page_1', 'body', 0]).type).toBe('paragraph');
		expect(session.get(['page_1', 'body', 0, 'content']).content).toBe('A');
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'content'], 1));
	});

	it('types into the first text property of a node that is not a text node', () => {
		const session = create_test_session();
		// A body whose new nodes are stories, built from schema defaults
		const schema = session.schema as any;
		schema.page.properties.body.default_node_type = 'story';
		delete session.config.inserters?.story;
		session.selection = node_caret(['page_1', 'body'], 0);
		const tr = session.tr;
		expect(type_into_new_node(tr)).toBe(true);
		session.apply(tr.insert_text('B'));
		expect(session.get(['page_1', 'body', 0]).type).toBe('story');
		expect(session.selection).toEqual(caret(['page_1', 'body', 0, 'title'], 1));
		expect(session.get(['page_1', 'body', 0, 'title']).content).toBe('B');
	});

	it('finds the new node when the inserter leaves the caret after it', () => {
		const session = create_test_session();
		const buttons = ['page_1', 'body', 0, 'buttons'];
		const length = session.get(buttons).nodes.length;
		// Like the demo's image grid inserter: insert, then a caret after the node
		session.config.inserters = {
			...session.config.inserters,
			button: (tr: any) => {
				const id = tr.generate_id();
				tr.create({ id, type: 'button', content: text(''), href: '' });
				tr.insert_nodes([id]);
				const after = tr.selection.focus_offset;
				tr.set_selection({
					type: 'node',
					path: tr.selection.path,
					anchor_offset: after,
					focus_offset: after
				});
			}
		};
		session.selection = node_caret(buttons, 0);
		const tr = session.tr;
		expect(type_into_new_node(tr)).toBe(true);
		session.apply(tr.insert_text('C'));
		expect(session.get(buttons).nodes.length).toBe(length + 1);
		expect(session.get([...buttons, 0, 'content']).content).toBe('C');
		expect(session.selection).toEqual(caret([...buttons, 0, 'content'], 1));
	});

	it('does nothing for a node selection that is not a caret', () => {
		const session = create_test_session();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: 1
		};
		expect(type_into_new_node(session.tr)).toBe(false);
	});
});

describe('SelectParentCommand', () => {
	it('climbs to the top level and then clears the selection', () => {
		const session = create_test_session();
		const command = new SelectParentCommand({ session, editable: true });
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 2
		};
		expect(command.is_enabled()).toBe(true);
		command.execute();
		expect(session.selection).toBeNull();
		expect(command.is_enabled()).toBe(false);
	});
});
