/**
 * Which edge gaps show (NodeGap.svelte, "Which gaps show"). An array shows
 * its edge gaps unless an enclosing array flows the same way; then only
 * while it is active: the innermost array the selection is in, and the
 * nearest enclosing one that flows the other way (core, nesting.ts,
 * active_arrays). An edge gap also steps back beside the node that holds
 * the selection.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode, Selection } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { arr, settle, t } from './test_utils.js';

function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const row = (r: number) =>
		add({
			id: `row_${r}`,
			type: 'row',
			cells: arr(
				[0, 1].map((c) =>
					add({ id: `cell_${r}_${c}`, type: 'table_cell', content: t(`${r}.${c}`) })
				)
			)
		});
	const inner = add({
		id: 'sec_inner',
		type: 'section',
		children: arr([add({ id: 'p_in', type: 'paragraph', content: t('Inner') })])
	});
	const outer = add({
		id: 'sec_outer',
		type: 'section',
		children: arr([add({ id: 'p_out', type: 'paragraph', content: t('Outer') }), inner])
	});
	const table = add({ id: 'table_1', type: 'table', rows: arr([row(0), row(1)]) });
	add({ id: 'page_1', type: 'playground', body: arr([table, outer]) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

/** Whether the array's leading and trailing gap have a box. */
function edge_gaps(container: HTMLElement, array_id: string) {
	const array = container.querySelector(`[data-array-id="${array_id}"]`)!;
	const has_box = (selector: string) => {
		const rect = array
			.querySelector(`:scope > ${selector} .svedit-selectable`)
			?.getBoundingClientRect();
		return rect !== undefined && rect.width > 0 && rect.height > 0;
	};
	return [has_box('.node-gap.gap-before'), has_box('.node-gap.last')];
}

/** Whether the array's leading and trailing marker have a box. */
function edge_markers(container: HTMLElement, array_id: string) {
	const array = container.querySelector(`[data-array-id="${array_id}"]`)!;
	const has_box = (selector: string) => {
		const rect = array
			.querySelector(`:scope > .gap-marker.gap-edge${selector}`)
			?.getBoundingClientRect();
		return rect !== undefined && rect.width > 0 && rect.height > 0;
	};
	return [has_box('.first'), has_box('.last')];
}

describe('edge gaps', () => {
	it('show unless an enclosing array flows the same way, and then only while active', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const text = (path: Selection['path']): Selection => ({
			type: 'text',
			path,
			anchor_offset: 0,
			focus_offset: 0
		});
		session.selection = text(['page_1', 'body', 0, 'rows', 1, 'cells', 0, 'content']);
		await settle();
		expect({
			rows: edge_gaps(container, 'table_1__rows'),
			cells_1: edge_gaps(container, 'row_1__cells'),
			cells_0: edge_gaps(container, 'row_0__cells'),
			body: edge_gaps(container, 'page_1__body')
		}).toEqual({
			// Active across the cells' axis.
			rows: [true, true],
			cells_1: [true, true],
			// No row encloses a row of cells: its edges show without the selection.
			cells_0: [true, true],
			// The body's leading gap is beside the table, which holds the selection.
			body: [false, true]
		});

		// Sections all flow down: of the nested ones only the innermost shows its edges.
		session.selection = text(['page_1', 'body', 1, 'children', 1, 'children', 0, 'content']);
		await settle();
		expect({
			inner: edge_gaps(container, 'sec_inner__children'),
			outer: edge_gaps(container, 'sec_outer__children'),
			body: edge_gaps(container, 'page_1__body'),
			rows: edge_gaps(container, 'table_1__rows'),
			cells_0: edge_gaps(container, 'row_0__cells')
		}).toEqual({
			inner: [true, true],
			outer: [false, false],
			body: [true, false],
			rows: [false, false],
			cells_0: [true, true]
		});
	});

	it('activates across the axis for a selection placed in an array its transaction creates', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const tr = session.tr;
		tr.create({ id: 'cell_2_0', type: 'table_cell', content: t('2.0') });
		tr.create({ id: 'cell_2_1', type: 'table_cell', content: t('2.1') });
		tr.create({ id: 'row_2', type: 'row', cells: arr(['cell_2_0', 'cell_2_1']) });
		tr.set(['table_1', 'rows'], arr(['row_0', 'row_1', 'row_2']));
		tr.set_selection({
			type: 'node',
			path: ['page_1', 'body', 0, 'rows', 2, 'cells'],
			anchor_offset: 1,
			focus_offset: 1
		});
		session.apply(tr);
		await settle();
		expect({
			cells_2: edge_gaps(container, 'row_2__cells'),
			rows: edge_gaps(container, 'table_1__rows')
		}).toEqual({
			cells_2: [true, true],
			// The rows flow across the new cells, so they are active with them.
			rows: [true, true]
		});
	});

	it('follow a layout that changes direction while the selection stays put', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		// In the table, so the sections stay idle throughout.
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'rows', 0, 'cells', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		// A breakpoint: a rule turns an array from a column into a row.
		const rules = document.createElement('style');
		document.head.append(rules);
		const as_row = (array_id: string) =>
			`[data-array-id="${array_id}"][data-array-id] { --row: 1; display: flex; }`;
		// A marker shows exactly where its gap does.
		const edges = () => {
			const gaps = {
				outer: edge_gaps(container, 'sec_outer__children'),
				inner: edge_gaps(container, 'sec_inner__children')
			};
			expect({
				outer: edge_markers(container, 'sec_outer__children'),
				inner: edge_markers(container, 'sec_inner__children')
			}).toEqual(gaps);
			return gaps;
		};
		try {
			// Columns inside the body's column.
			expect(edges()).toEqual({ outer: [false, false], inner: [false, false] });
			// A row inside a column shares no line with it; the column inside it
			// still has the body around it.
			rules.textContent = as_row('sec_outer__children');
			await settle();
			expect(edges()).toEqual({ outer: [true, true], inner: [false, false] });
			// A row inside a row.
			rules.textContent = as_row('sec_outer__children') + as_row('sec_inner__children');
			await settle();
			expect(edges()).toEqual({ outer: [true, true], inner: [false, false] });
			// Only the inner one is a row: nothing around it flows its way.
			rules.textContent = as_row('sec_inner__children');
			await settle();
			expect(edges()).toEqual({ outer: [false, false], inner: [true, true] });
			rules.textContent = '';
			await settle();
			expect(edges()).toEqual({ outer: [false, false], inner: [false, false] });
		} finally {
			rules.remove();
		}
	});
});
