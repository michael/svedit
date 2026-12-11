/**
 * Gap geometry tokens. Across the flow axis a gap and its marker span the
 * reference node, or the element `--node-caret-extent` names (a table, so
 * the column gaps of a row of cells run through every row). Node resets the
 * token, so an array nested inside a cell keeps its own extent. A node's
 * reference box is named through `--node-anchor`, which a component can
 * move to a descendant; `--node-box` names the node element only where a
 * component applies it.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { Session, define_document_schema } from '@svedit/core';
import Svedit from '../lib/Svedit.js';
import ExtentTable from './testing_components/ExtentTable.js';
import { settle } from './test_utils.js';
import type { DocumentNode, DocumentSchema } from '@svedit/core';

// Widened, as the editor components take a session of any schema
const schema: DocumentSchema = define_document_schema({
	xt_document: {
		kind: 'document',
		properties: { body: { type: 'node_array', node_types: ['xt_table', 'xt_tab'] } }
	},
	xt_table: {
		kind: 'block',
		properties: { rows: { type: 'node_array', node_types: ['xt_row'] } }
	},
	xt_row: {
		kind: 'block',
		properties: { cells: { type: 'node_array', node_types: ['xt_cell'] } }
	},
	xt_cell: {
		kind: 'block',
		properties: { content: { type: 'node_array', node_types: ['xt_text'] } }
	},
	xt_text: {
		kind: 'text',
		properties: { content: { type: 'text', allow_newlines: false } }
	},
	xt_tab: {
		kind: 'block',
		properties: { title: { type: 'text', allow_newlines: false } }
	}
});

const text = (content: string) => ({ content, marks: [], annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	const rows: string[] = [];
	for (const r of [1, 2]) {
		const cells: string[] = [];
		for (const c of [1, 2]) {
			const content: string[] = [];
			for (const t of [1, 2]) {
				const id = `text_${r}_${c}_${t}`;
				nodes[id] = { id, type: 'xt_text', content: text(`R${r}C${c} ${t}`) };
				content.push(id);
			}
			const id = `cell_${r}_${c}`;
			nodes[id] = { id, type: 'xt_cell', content: array(content) };
			cells.push(id);
		}
		const id = `row_${r}`;
		nodes[id] = { id, type: 'xt_row', cells: array(cells) };
		rows.push(id);
	}
	nodes.table_1 = { id: 'table_1', type: 'xt_table', rows: array(rows) };
	nodes.tab_1 = { id: 'tab_1', type: 'xt_tab', title: text('First tab') };
	nodes.tab_2 = { id: 'tab_2', type: 'xt_tab', title: text('Second tab') };
	nodes.xt_doc = {
		id: 'xt_doc',
		type: 'xt_document',
		body: array(['table_1', 'tab_1', 'tab_2'])
	};
	const node_components = Object.fromEntries(
		Object.keys(schema).map((type) => [type, ExtentTable])
	);
	return new Session(
		schema,
		{ document_id: 'xt_doc', nodes },
		{
			generate_id: () => crypto.randomUUID(),
			system_components: {},
			node_components,
			inserters: {},
			visibility_culling: false
		}
	);
}

async function setup() {
	const session = make_session();
	const { container } = await render(
		createElement(Svedit, { session, editable: true, path: ['xt_doc'] })
	);
	await settle({ rafs: 6, ms: 100 });
	return container;
}

const rect = (el: Element | null) => el!.getBoundingClientRect();

function gap(container: Element, array_path: string, offset: number) {
	return container.querySelector(
		`.node-gap[data-gap-array-path="${array_path}"][data-gap-offset="${offset}"] .svedit-selectable`
	);
}
function marker(container: Element, array_path: string, offset: number) {
	return container.querySelector(
		`.gap-marker[data-gap-array-path="${array_path}"][data-gap-offset="${offset}"]`
	);
}
function node(container: Element, path: string) {
	return container.querySelector(`[data-type="node"][data-path="${path}"]`);
}

/** Expects two edges to agree within a pixel. */
function expect_edge(actual: number, expected: number, label: string) {
	expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThan(1);
}

describe('gap geometry tokens', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('spans the column gaps of a row of cells across the element --node-caret-extent names', async () => {
		const container = await setup();
		const table = rect(container.querySelector('.xt-table'));
		const cell = rect(node(container, 'xt_doc__body__0__rows__1__cells__0'));
		// The second row starts well below the table's top, so the extent is not the cell's
		expect(cell.top - table.top).toBeGreaterThan(20);

		const cells = 'xt_doc__body__0__rows__1__cells';
		for (const offset of [0, 1, 2]) {
			for (const [kind, el] of [
				['gap', gap(container, cells, offset)],
				['marker', marker(container, cells, offset)]
			] as const) {
				expect(el, `${kind} ${offset}`).not.toBeNull();
				const box = rect(el);
				expect_edge(box.top, table.top, `${kind} ${offset} top`);
				expect_edge(box.bottom, table.bottom, `${kind} ${offset} bottom`);
			}
		}
		// Along the flow the mid gap still sits between the two cells
		const mid = rect(gap(container, cells, 1));
		const next = rect(node(container, 'xt_doc__body__0__rows__1__cells__1'));
		expect(mid.left).toBeGreaterThanOrEqual(cell.right - 1);
		expect(mid.right).toBeLessThanOrEqual(next.left + 1);
	});

	it('does not pass --node-caret-extent on to an array nested inside a node', async () => {
		const container = await setup();
		const table = rect(container.querySelector('.xt-table'));
		const content = 'xt_doc__body__0__rows__1__cells__0__content';
		const first = rect(node(container, `${content}__0`));
		expect(table.right - first.right, 'the cell is narrower than the table').toBeGreaterThan(20);
		for (const [kind, el] of [
			['gap', gap(container, content, 1)],
			['marker', marker(container, content, 1)]
		] as const) {
			expect(el, kind).not.toBeNull();
			const box = rect(el);
			expect_edge(box.left, first.left, `${kind} left`);
			expect_edge(box.right, first.right, `${kind} right`);
		}
		expect(
			getComputedStyle(node(container, 'xt_doc__body__0__rows__1__cells__0')!).getPropertyValue(
				'--node-caret-extent'
			)
		).toBe('');
	});

	it('names each node once, and places the gaps of a node whose reference box moved to a child against that child', async () => {
		const container = await setup();
		// A plain node carries one name, its reference box
		const plain = node(container, 'xt_doc__body__0__rows__0__cells__0__content__0')!;
		expect(getComputedStyle(plain).anchorName).toBe(
			'--xt_doc__body__0__rows__0__cells__0__content__0'
		);

		const tab = node(container, 'xt_doc__body__1')!;
		const head = tab.querySelector('.xt-tab-head')!;
		expect(getComputedStyle(tab).anchorName).toBe('--box-xt_doc__body__1');
		expect(getComputedStyle(head).anchorName).toBe('--xt_doc__body__1');

		const head_box = rect(head);
		const tab_box = rect(tab);
		expect(head_box.left - tab_box.left, 'the head is inset').toBeGreaterThan(20);
		// The gap after the first tab and its marker span the head, not the tab
		for (const [kind, el] of [
			['gap', gap(container, 'xt_doc__body', 2)],
			['marker', marker(container, 'xt_doc__body', 2)]
		] as const) {
			expect(el, kind).not.toBeNull();
			const box = rect(el);
			expect_edge(box.left, head_box.left, `${kind} left`);
			expect_edge(box.right, head_box.right, `${kind} right`);
		}
	});
});
