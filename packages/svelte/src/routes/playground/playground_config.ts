import {
	SelectAllCommand,
	InsertDefaultNodeCommand,
	AddNewLineCommand,
	BreakTextNodeCommand,
	UndoCommand,
	RedoCommand,
	SelectParentCommand,
	LevelStepCommand,
	define_keymap,
	can_insert_nodes
} from 'svedit';
import type { Component } from 'svelte';
import type { DocumentPath, NodeSelection, Transaction } from 'svedit';
import nanoid from '@svedit/demo-shared/src/nanoid.js';
import GapInsertTool from '../components/GapInsertTool.svelte';

import Root from './components/Root.svelte';
import Text from './components/Text.svelte';
import Tabs from './components/Tabs.svelte';
import Tab from './components/Tab.svelte';
import Deck from './components/Deck.svelte';
import Card from './components/Card.svelte';
import Stack from './components/Stack.svelte';
import Carousel from './components/Carousel.svelte';
import Slide from './components/Slide.svelte';
import Accordion from './components/Accordion.svelte';
import AccordionItem from './components/AccordionItem.svelte';
import Section from './components/Section.svelte';
import Outline from './components/Outline.svelte';
import Pinboard from './components/Pinboard.svelte';
import Pin from './components/Pin.svelte';
import Canvas from './components/Canvas.svelte';
import Sticky from './components/Sticky.svelte';
import Table from './components/Table.svelte';
import Row from './components/Row.svelte';
import TableCell from './components/TableCell.svelte';
import Chips from './components/Chips.svelte';
import Chip from './components/Chip.svelte';
import Hero from './components/Hero.svelte';
import Timeline from './components/Timeline.svelte';
import Event from './components/Event.svelte';
import Grid from './components/Grid.svelte';
import Cell from './components/Cell.svelte';
import Wrap from './components/Wrap.svelte';

const node_array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });
const random_hue = () => Math.floor(Math.random() * 360);

/** A node before it has an id. `tr.create` fills every property the schema has a default for. */
type NewNode = { type: string; [property: string]: unknown };

/** Creates the node with a fresh id and returns the id. */
function make(tr: Transaction, node: NewNode) {
	const id = nanoid();
	tr.create({ ...node, id });
	return id;
}

/**
 * Creates the node and inserts it at the selection. Returns false without
 * any change when the array has no room (max_items).
 */
function insert(tr: Transaction, node: NewNode) {
	return tr.insert_nodes([make(tr, node)]) !== false;
}

/**
 * Inserts a node whose text property should receive the caret. Mirrors the
 * demo's text inserters: insert, then point the selection at the new node's
 * text so the author types straight away.
 */
function insert_with_caret(tr: Transaction, node: NewNode, text_property: string) {
	if (!insert(tr, node)) return false;
	const after = tr.selection as NodeSelection;
	tr.set_selection({
		type: 'text',
		path: [...after.path, after.focus_offset - 1, text_property],
		anchor_offset: 0,
		focus_offset: 0
	});
}

/** A text block, empty or holding pasted content, with the caret in it. */
function insert_text_block(tr: Transaction, type: string, content?: unknown) {
	return insert_with_caret(tr, content === undefined ? { type } : { type, content }, 'content');
}

const make_paragraph = (tr: Transaction) => make(tr, { type: 'paragraph' });
const make_row = (tr: Transaction, columns: number) =>
	make(tr, {
		type: 'row',
		cells: node_array(Array.from({ length: columns }, () => make(tr, { type: 'table_cell' })))
	});
const tab = (tr: Transaction): NewNode => ({
	type: 'tab',
	content: node_array([make_paragraph(tr)])
});
const accordion_item = (tr: Transaction): NewNode => ({
	type: 'accordion_item',
	answer: node_array([make_paragraph(tr)])
});

export const playground_config = {
	generate_id: nanoid,
	system_components: {
		node_gap_tools: GapInsertTool
	},
	node_components: {
		playground: Root,
		paragraph: Text,
		heading: Text,
		tabs: Tabs,
		tab: Tab,
		deck: Deck,
		card: Card,
		stack: Stack,
		carousel: Carousel,
		slide: Slide,
		accordion: Accordion,
		accordion_item: AccordionItem,
		section: Section,
		outline: Outline,
		pinboard: Pinboard,
		pin: Pin,
		canvas: Canvas,
		sticky: Sticky,
		table: Table,
		row: Row,
		table_cell: TableCell,
		chips: Chips,
		chip: Chip,
		hero: Hero,
		timeline: Timeline,
		event: Event,
		grid: Grid,
		cell: Cell,
		wrap: Wrap
	} satisfies Record<string, Component>,
	inserters: {
		paragraph(tr: Transaction, content?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			return insert_text_block(tr, 'paragraph', content);
		},
		heading(tr: Transaction, content?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			return insert_text_block(tr, 'heading', content);
		},

		tab(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert_with_caret(tr, tab(tr), 'label');
		},
		tabs(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, {
				type: 'tabs',
				items: node_array([make(tr, tab(tr)), make(tr, tab(tr))])
			});
		},

		card(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert_with_caret(tr, { type: 'card', hue: random_hue() }, 'title');
		},
		deck(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'deck', cards: node_array([make(tr, { type: 'card' })]) });
		},
		stack(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'stack', cards: node_array([make(tr, { type: 'card' })]) });
		},

		slide(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert_with_caret(tr, { type: 'slide' }, 'title');
		},
		carousel(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'carousel', slides: node_array([make(tr, { type: 'slide' })]) });
		},

		accordion_item(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert_with_caret(tr, accordion_item(tr), 'question');
		},
		accordion(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'accordion', items: node_array([make(tr, accordion_item(tr))]) });
		},

		section(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			if (!insert(tr, { type: 'section', children: node_array([make_paragraph(tr)]) }))
				return false;
			const after = tr.selection as NodeSelection;
			tr.set_selection({
				type: 'text',
				path: [...after.path, after.focus_offset - 1, 'children', 0, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		outline(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			if (!insert(tr, { type: 'outline', children: node_array([make_paragraph(tr)]) }))
				return false;
			const after = tr.selection as NodeSelection;
			tr.set_selection({
				type: 'text',
				path: [...after.path, after.focus_offset - 1, 'children', 0, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},

		// Position is meaning on the pinboard and the canvas, so the inserter
		// takes it as its argument. Without one (Enter in an empty array) a pin
		// takes the next free cell in reading order and a note the schema's
		// default position.
		pin(tr: Transaction, position?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			const count = tr.get(tr.selection.path)?.nodes?.length ?? 0;
			const cell = (position as { x: number; y: number } | undefined) ?? {
				x: (count % 4) + 1,
				y: Math.floor(count / 4) + 1
			};
			return insert_with_caret(tr, { type: 'pin', ...cell }, 'content');
		},
		pinboard(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'pinboard', pins: node_array([make(tr, { type: 'pin' })]) });
		},
		sticky(tr: Transaction, position?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			const at = position as { x: number; y: number } | undefined;
			return insert_with_caret(tr, { type: 'sticky', ...at, hue: random_hue() }, 'content');
		},
		canvas(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'canvas' });
		},

		// A cell gap belongs to one row, but a cell is a column: insert one at
		// the same offset in every row of the table, caret in this row's.
		table_cell(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			const selection = tr.selection;
			if (selection.type !== 'node') return false;
			const cells_path = selection.path;
			const offset = selection.anchor_offset;
			const rows_path = cells_path.slice(0, -2);
			const row_index = cells_path.at(-2) as number;
			const row_count: number = tr.get(rows_path)?.nodes?.length ?? 0;
			for (let i = 0; i < row_count; i++) {
				tr.set_selection({
					type: 'node',
					path: [...rows_path, i, 'cells'],
					anchor_offset: offset,
					focus_offset: offset
				});
				insert(tr, { type: 'table_cell' });
			}
			tr.set_selection({
				type: 'text',
				path: [...rows_path, row_index, 'cells', offset, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		row(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			const selection = tr.selection;
			if (selection.type !== 'node') return false;
			const rows_path: DocumentPath = selection.path;
			const first_row = tr.get(rows_path)?.nodes?.[0];
			const columns: number = first_row ? (tr.get(first_row)?.cells?.nodes?.length ?? 2) : 2;
			if (tr.insert_nodes([make_row(tr, columns)]) === false) return false;
			tr.set_selection({
				type: 'text',
				path: [...rows_path, selection.anchor_offset, 'cells', 0, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		},
		table(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			const rows = [make_row(tr, 3), make_row(tr, 3), make_row(tr, 3)];
			return insert(tr, { type: 'table', rows: node_array(rows) });
		},

		chip(tr: Transaction, content?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			return insert_text_block(tr, 'chip', content);
		},
		chips(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'chips', items: node_array([make(tr, { type: 'chip' })]) });
		},
		hero(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, {
				type: 'hero',
				media: node_array([make(tr, { type: 'card', hue: 40 })]),
				caption: node_array([make_paragraph(tr)])
			});
		},

		cell(tr: Transaction, content?: unknown) {
			if (!can_insert_nodes(tr)) return false;
			return insert_text_block(tr, 'cell', content);
		},
		grid(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			const cells = Array.from({ length: 3 }, () => make(tr, { type: 'cell' }));
			return insert(tr, { type: 'grid', cells: node_array(cells) });
		},
		wrap(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			const cells = Array.from({ length: 5 }, () => make(tr, { type: 'cell' }));
			return insert(tr, { type: 'wrap', align: 'center', cells: node_array(cells) });
		},

		event(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert_with_caret(tr, { type: 'event' }, 'date');
		},
		timeline(tr: Transaction) {
			if (!can_insert_nodes(tr)) return false;
			return insert(tr, { type: 'timeline', events: node_array([make(tr, { type: 'event' })]) });
		}
	},

	create_commands_and_keymap: (context: unknown) => {
		const ctx = context as ConstructorParameters<typeof SelectAllCommand>[0];
		const commands = {
			select_all: new SelectAllCommand(ctx),
			insert_default_node: new InsertDefaultNodeCommand(ctx),
			add_new_line: new AddNewLineCommand(ctx),
			break_text_node: new BreakTextNodeCommand(ctx),
			undo: new UndoCommand(ctx),
			redo: new RedoCommand(ctx),
			select_parent: new SelectParentCommand(ctx),
			step_after: new LevelStepCommand('after', ctx),
			step_before: new LevelStepCommand('before', ctx)
		};
		const keymap = define_keymap({
			'meta+a,ctrl+a': [commands.select_all],
			enter: [commands.break_text_node, commands.add_new_line, commands.insert_default_node],
			'shift+enter': [commands.add_new_line],
			'meta+z,ctrl+z': [commands.undo],
			'meta+shift+z,ctrl+shift+z': [commands.redo],
			escape: [commands.select_parent],
			'arrowdown,arrowright': [commands.step_after],
			'arrowup,arrowleft': [commands.step_before]
		});
		return { commands, keymap };
	}
};
