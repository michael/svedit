/**
 * A small document model for the bindings' tests of arrays nested in each
 * other: a column body, nested sections, a table of rows of cells, a
 * wrapping row, a deck of overlapping cards and a list whose items start
 * with a text and end with an array. Its styles are in nesting_fixture.css;
 * each binding brings the node components.
 */
import {
	SelectAllCommand,
	InsertDefaultNodeCommand,
	AddNewLineCommand,
	BreakTextNodeCommand,
	UndoCommand,
	RedoCommand,
	SelectParentCommand,
	LevelStepCommand,
	define_document_schema,
	define_keymap,
	fill_document_defaults
} from '@svedit/core';
import type {
	Document,
	DocumentNode,
	DocumentSchema,
	NodeSelection,
	Transaction
} from '@svedit/core';
import nanoid from './nanoid.js';

// Widened, as the editor components take a session of any schema
export const nesting_schema: DocumentSchema = define_document_schema({
	nf_page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['nf_text', 'nf_section', 'nf_table', 'nf_wrap', 'nf_deck', 'nf_list'],
				default_node_type: 'nf_text'
			}
		}
	},
	nf_text: {
		kind: 'text',
		properties: { content: { type: 'text', mark_types: [], allow_newlines: true } }
	},
	// A column inside a column, to any depth
	nf_section: {
		kind: 'block',
		properties: {
			children: {
				type: 'node_array',
				node_types: ['nf_text', 'nf_section'],
				default_node_type: 'nf_text'
			}
		}
	},
	// A column of rows, each a row of cells
	nf_table: {
		kind: 'block',
		properties: {
			rows: { type: 'node_array', node_types: ['nf_row'], default_node_type: 'nf_row' }
		}
	},
	nf_row: {
		kind: 'block',
		properties: {
			cells: { type: 'node_array', node_types: ['nf_cell'], default_node_type: 'nf_cell' }
		}
	},
	nf_cell: {
		kind: 'block',
		properties: { content: { type: 'text', mark_types: [], allow_newlines: false } }
	},
	// A wrapping row with `columns` tiles per line
	nf_wrap: {
		kind: 'block',
		properties: {
			columns: { type: 'integer', default: 3 },
			tiles: { type: 'node_array', node_types: ['nf_tile'], default_node_type: 'nf_tile' }
		}
	},
	nf_tile: {
		kind: 'text',
		properties: { content: { type: 'text', mark_types: [], allow_newlines: false } }
	},
	// A row of cards that overlap
	nf_deck: {
		kind: 'block',
		properties: {
			cards: { type: 'node_array', node_types: ['nf_card'], default_node_type: 'nf_card' }
		}
	},
	nf_card: {
		kind: 'block',
		properties: { title: { type: 'text', mark_types: [], allow_newlines: false } }
	},
	// An item starts with its question and ends with its answer array
	nf_list: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['nf_item'], default_node_type: 'nf_item' }
		}
	},
	nf_item: {
		kind: 'block',
		properties: {
			question: { type: 'text', mark_types: [], allow_newlines: false },
			answer: { type: 'node_array', node_types: ['nf_text'], default_node_type: 'nf_text' }
		}
	}
});

/** The fixture's node types, each of which needs a node component. */
export const nesting_node_types = Object.keys(nesting_schema);

/** A text property value without marks or annotations. */
export const nf_text = (content: string) => ({ content, marks: [], annotations: [] });
/** A node array value without marks or annotations. */
export const nf_array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

type CommandContext = ConstructorParameters<typeof SelectAllCommand>[0];

/**
 * A session config for the fixture: every node is positioned, the arrow keys
 * step between levels. `node_components` maps each of `nesting_node_types`
 * to the binding's component.
 */
export function make_nesting_config(
	node_components: Record<string, unknown>,
	system_components: Record<string, unknown> = {}
) {
	return {
		generate_id: nanoid,
		system_components,
		node_components,
		visibility_culling: false,
		inserters: {
			nf_text(tr: Transaction, content: unknown = nf_text('')) {
				const id = nanoid();
				tr.create({ id, type: 'nf_text', content });
				tr.insert_nodes([id]);
				const after = tr.selection as NodeSelection;
				tr.set_selection({
					type: 'text',
					path: [...after.path, after.focus_offset - 1, 'content'],
					anchor_offset: 0,
					focus_offset: 0
				});
			}
		},
		create_commands_and_keymap: (context: unknown) => {
			const ctx = context as CommandContext;
			const commands = {
				select_all: new SelectAllCommand(ctx),
				insert_default_node: new InsertDefaultNodeCommand(ctx),
				add_new_line: new AddNewLineCommand(ctx),
				break_text_node: new BreakTextNodeCommand(ctx),
				undo: new UndoCommand(ctx),
				redo: new RedoCommand(ctx),
				select_parent: new SelectParentCommand(ctx),
				step_after: new LevelStepCommand('after', ctx),
				step_before: new LevelStepCommand('before', ctx),
				step_right: new LevelStepCommand('right', ctx),
				step_left: new LevelStepCommand('left', ctx)
			};
			const keymap = define_keymap({
				'meta+a,ctrl+a': [commands.select_all],
				enter: [commands.break_text_node, commands.add_new_line, commands.insert_default_node],
				'shift+enter': [commands.add_new_line],
				'meta+z,ctrl+z': [commands.undo],
				'meta+shift+z,ctrl+shift+z': [commands.redo],
				escape: [commands.select_parent],
				arrowdown: [commands.step_after],
				arrowup: [commands.step_before],
				arrowright: [commands.step_right],
				arrowleft: [commands.step_left]
			});
			return { commands, keymap };
		}
	};
}

/** Collects nodes into a document whose root is the `nf_page` `page_1`. */
function builder() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const text = (id: string, content: string = id) =>
		add({ id, type: 'nf_text', content: nf_text(content) });
	const section = (id: string, children: string[]) =>
		add({ id, type: 'nf_section', children: nf_array(children) });
	const page = (body: string[]): Document => {
		add({ id: 'page_1', type: 'nf_page', body: nf_array(body) });
		return fill_document_defaults({ document_id: 'page_1', nodes }, nesting_schema);
	};
	return { add, text, section, page };
}

/**
 *   body       [table_1, sec_outer]
 *   table_1    rows [row_0, row_1], each with the cells cell_<r>_0 and cell_<r>_1
 *   sec_outer  [p_out, sec_inner]
 *   sec_inner  [p_in]
 */
export function nesting_axes_doc(): Document {
	const { add, text, section, page } = builder();
	const row = (r: number) =>
		add({
			id: `row_${r}`,
			type: 'nf_row',
			cells: nf_array(
				[0, 1].map((c) =>
					add({ id: `cell_${r}_${c}`, type: 'nf_cell', content: nf_text(`${r}.${c}`) })
				)
			)
		});
	const inner = section('sec_inner', [text('p_in', 'Inner')]);
	const outer = section('sec_outer', [text('p_out', 'Outer'), inner]);
	const table = add({ id: 'table_1', type: 'nf_table', rows: nf_array([row(0), row(1)]) });
	return page([table, outer]);
}

/**
 * The texts p_1 and p_2, the section sec_1 holding p_a and p_b, and with
 * `with_last` the text p_3 after it.
 */
export function nesting_section_doc(with_last = false): Document {
	const { text, section, page } = builder();
	const children = ['p_a', 'p_b'].map((id) => text(id, `Inside ${id}`));
	const body = [text('p_1', 'First.'), text('p_2', 'Second.'), section('sec_1', children)];
	if (with_last) body.push(text('p_3', 'Last.'));
	return page(body);
}

/** The texts p_1 and p_2. */
export function nesting_texts_doc(): Document {
	const { text, page } = builder();
	return page(['p_1', 'p_2'].map((id) => text(id, `Text ${id}`)));
}

/** The wrapping row wrap_1 with the tiles tile_1 to tile_3, `columns` per line. */
export function nesting_wrap_doc(columns: number): Document {
	const { add, page } = builder();
	const tiles = [1, 2, 3].map((n) =>
		add({ id: `tile_${n}`, type: 'nf_tile', content: nf_text(`${n}`) })
	);
	return page([add({ id: 'wrap_1', type: 'nf_wrap', columns, tiles: nf_array(tiles) })]);
}

/** The text p_1 and the deck deck_1 of the cards card_0 to card_2. */
export function nesting_deck_doc(): Document {
	const { add, text, page } = builder();
	const cards = [0, 1, 2].map((i) =>
		add({ id: `card_${i}`, type: 'nf_card', title: nf_text(`Card ${i}`) })
	);
	return page([
		text('p_1', 'Before.'),
		add({ id: 'deck_1', type: 'nf_deck', cards: nf_array(cards) })
	]);
}

/**
 *   body       [p_top, sec_a, p_end, list]
 *   sec_a      [p_a1, sec_b]
 *   sec_b      [p_b1, p_b2]
 *   list       items [item]
 *   item       question, then answer [p_ans]
 */
export function nesting_levels_doc(): Document {
	const { add, text, section, page } = builder();
	const sec_b = section('sec_b', [text('p_b1'), text('p_b2')]);
	const sec_a = section('sec_a', [text('p_a1'), sec_b]);
	const item = add({
		id: 'item',
		type: 'nf_item',
		question: nf_text('Question'),
		answer: nf_array([text('p_ans')])
	});
	const list = add({ id: 'list', type: 'nf_list', items: nf_array([item]) });
	return page([text('p_top'), sec_a, text('p_end'), list]);
}
