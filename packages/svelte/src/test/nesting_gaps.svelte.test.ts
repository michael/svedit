/**
 * Gaps of arrays nested in each other (NodeGap, "Which gaps show";
 * docs/insertion-geometry.md, "Where arrays nest"): every array shows all
 * its gaps wherever the selection is, the edge gap of an array nested in one
 * that flows the same way keeps to a narrow band, and a
 * press takes the deepest gap under it. The first test document: a column of
 * two stories, each with a row of buttons, and a list, a column of list
 * items. The second: the playground's sections, columns nested in columns.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import SveditTest from './testing_components/SveditTest.svelte';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import create_test_session from './create_test_session.js';
import { serialize_path } from '../lib/index.js';
import { arr, settle, t } from './test_utils.js';
import {
	element_at,
	gap_array_of,
	gap_at,
	gap_offset_of,
	marker_at
} from '@svedit/demo-shared/src/test_dom.js';
import type { Document, DocumentNode, DocumentPath, Selection } from '../lib/types.js';

const BODY: DocumentPath = ['page_1', 'body'];
const BUTTONS: DocumentPath = [...BODY, 0, 'buttons'];
const LIST: DocumentPath = [...BODY, 2, 'list_items'];

const caret_in = (path: DocumentPath): Selection => ({
	type: 'text',
	path,
	anchor_offset: 0,
	focus_offset: 0
});

async function setup(selection: Selection | null = null) {
	const session = create_test_session();
	session.config = { ...session.config, visibility_culling: false };
	const { container, unmount } = await render(SveditTest, { session });
	container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
	session.selection = selection;
	await settle();
	return { session, container: container as HTMLElement, unmount };
}

/** Whether the gap at an offset has a box, and whether its marker does. */
function shown(container: HTMLElement, path: DocumentPath, offset: number) {
	const selectable = gap_at(container, path, offset)?.querySelector('.svedit-selectable');
	expect(selectable, `gap ${path.join('.')} ${offset}`).toBeTruthy();
	const marker = marker_at(container, path, offset);
	return {
		gap: getComputedStyle(selectable!).display !== 'none',
		marker: !!marker && getComputedStyle(marker).display !== 'none'
	};
}
const SHOWN = { gap: true, marker: true };

/** The size of an edge gap's hit area and of its marker along the flow. */
function edge(
	container: HTMLElement,
	path: DocumentPath,
	offset: number,
	axis: 'width' | 'height'
) {
	const selectable = gap_at(container, path, offset)!.querySelector('.svedit-selectable')!;
	const marker = marker_at(container, path, offset)!;
	return {
		gap: Math.round(selectable.getBoundingClientRect()[axis]),
		marker: Math.round(marker.getBoundingClientRect()[axis])
	};
}
// --node-caret-nested-edge-gap
const NESTED_EDGE = { gap: 8, marker: 8 };

describe('gaps of nested arrays', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('shows every gap of every array while nothing is selected', async () => {
		const { container } = await setup();
		for (let offset = 0; offset <= 3; offset++) {
			expect(shown(container, BODY, offset), `body ${offset}`).toEqual(SHOWN);
		}
		// The list is a column in the body's column, the buttons a row in it
		for (let offset = 0; offset <= 2; offset++) {
			expect(shown(container, LIST, offset), `list ${offset}`).toEqual(SHOWN);
		}
		expect(shown(container, BUTTONS, 0), 'before the first button').toEqual(SHOWN);
		expect(shown(container, BUTTONS, 1), 'after the last button').toEqual(SHOWN);
	});

	it('keeps the gaps beside the node that holds the caret, and those of the other arrays', async () => {
		const { container } = await setup(caret_in([...LIST, 0, 'content']));
		expect(shown(container, LIST, 0)).toEqual(SHOWN);
		expect(shown(container, LIST, 2)).toEqual(SHOWN);
		expect(shown(container, BODY, 2), 'before the list').toEqual(SHOWN);
		expect(shown(container, BODY, 3), 'after the list').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'between the stories').toEqual(SHOWN);
		expect(shown(container, BUTTONS, 0), 'in a story without the caret').toEqual(SHOWN);
	});

	it('widens the hit area of a nested edge to cover the gap around it', async () => {
		const { container } = await setup();
		// Half of what the band (8px) lacks to the smallest gap between two nodes (16px)
		const widened = (path: DocumentPath, offset: number) =>
			getComputedStyle(
				gap_at(container, path, offset)!.querySelector('.svedit-selectable')!,
				'::after'
			).top;
		expect(widened(LIST, 0), 'before the first list item').toBe('-4px');
		expect(widened(LIST, 2), 'after the last list item').toBe('-4px');
		expect(widened(BODY, 0), 'a top-level edge').toBe('0px');
	});

	it('keeps a nested edge gap to a narrow band, and a top-level edge as it is', async () => {
		const { container } = await setup();
		// The list is a column in the body's column: its edges share their
		// seams with the body's gaps
		expect(edge(container, LIST, 0, 'height'), 'before the first list item').toEqual(NESTED_EDGE);
		expect(edge(container, LIST, 2, 'height'), 'after the last list item').toEqual(NESTED_EDGE);
		// A gap between two nodes of a nested array is not an edge
		const between = edge(container, LIST, 1, 'height');
		expect(between.gap, 'between two list items').toBeGreaterThanOrEqual(16);
		// A top-level edge keeps its size
		const top = edge(container, BODY, 0, 'height');
		expect(top.gap, 'before the first story').toBe(24);
		expect(top.marker, 'before the first story').toBeGreaterThanOrEqual(16);
		// The buttons are a row in the body's column: no gap of the body
		// shares a seam with theirs
		const across = edge(container, BUTTONS, 0, 'width');
		expect(across.gap, 'before the first button').toBeGreaterThanOrEqual(16);
		expect(across.marker, 'before the first button').toBeGreaterThanOrEqual(16);
	});

	it('follows an array that turns from a row into a column', async () => {
		const { container } = await setup(caret_in([...BUTTONS, 0, 'content']));
		const as_row = edge(container, BUTTONS, 0, 'width');
		expect(as_row.gap, 'a row in a column').toBeGreaterThanOrEqual(16);
		expect(as_row.marker, 'a row in a column').toBeGreaterThanOrEqual(16);
		const buttons = element_at(container, BUTTONS, 'node_array') as HTMLElement;

		// As a breakpoint would: the buttons stack, so their edges share
		// their seams with the body's gaps beside the story
		buttons.style.setProperty('--row', '0');
		buttons.style.flexDirection = 'column';
		await settle();
		expect(edge(container, BUTTONS, 0, 'height'), 'before the first button').toEqual(NESTED_EDGE);
		expect(edge(container, BUTTONS, 1, 'height'), 'after the last button').toEqual(NESTED_EDGE);
		expect(shown(container, BODY, 0), 'before the story').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'after the story').toEqual(SHOWN);

		// And back, without a resize of the array or the window
		buttons.style.setProperty('--row', '1');
		buttons.style.flexDirection = 'row';
		await settle();
		expect(edge(container, BUTTONS, 0, 'width'), 'a row again').toEqual(as_row);
	});

	it('counts the depth of an array in --svedit-depth', async () => {
		const { container } = await setup();
		const depth = (path: DocumentPath) =>
			getComputedStyle(element_at(container, path, 'node_array')!).getPropertyValue(
				'--svedit-depth'
			);
		expect(depth(BODY)).toBe('0');
		expect(depth(LIST)).toBe('1');
		expect(depth(BUTTONS)).toBe('1');
	});
});

const PAGE: DocumentPath = ['page_1', 'body'];
const TABLE_ROWS: DocumentPath = [...PAGE, 0, 'rows'];
const OUTER: DocumentPath = [...PAGE, 2, 'children'];
const INNER: DocumentPath = [...OUTER, 1, 'children'];

/**
 * A table, a paragraph, then a section holding a paragraph and a section
 * with one paragraph. The sections nest without padding, as columns in the
 * body's column.
 */
async function setup_sections(selection: Selection | null = null) {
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
	const paragraph = add({ id: 'p_1', type: 'paragraph', content: t('Between') });
	add({ id: 'page_1', type: 'playground', body: arr([table, paragraph, outer]) });
	const doc: Document = { document_id: 'page_1', nodes };
	const session = new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
	const { container } = await render(LabNestingTest, { session });
	await settle();
	session.selection = selection;
	await settle();
	return { session, container: container as HTMLElement };
}

/** Whether the array's leading and trailing gap, and their markers, have a box. */
function edges_with_box(container: HTMLElement, path: DocumentPath) {
	const count = element_at(container, path, 'node_array')!.querySelectorAll(
		':scope > [data-type="node"]'
	).length;
	const has_box = (el: Element | null | undefined) => {
		const box = el?.getBoundingClientRect();
		return box !== undefined && box.width > 0 && box.height > 0;
	};
	return [0, count].map((offset) => ({
		gap: has_box(gap_at(container, path, offset)?.querySelector('.svedit-selectable')),
		marker: has_box(marker_at(container, path, offset))
	}));
}

/** The gap a press at the point lands in: the hit area on top there takes it. */
function press(x: number, y: number) {
	const target = document.elementFromPoint(x, y)!;
	target.dispatchEvent(
		new PointerEvent('pointerdown', {
			pointerType: 'mouse',
			bubbles: true,
			cancelable: true,
			button: 0,
			clientX: x,
			clientY: y
		})
	);
	return `${gap_array_of(target)} ${gap_offset_of(target)}`;
}

function move_pointer(x: number, y: number) {
	document.dispatchEvent(
		new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true, clientX: x, clientY: y })
	);
}

describe('edge gaps of arrays nested along the same axis', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('have a box wherever the selection is', async () => {
		const { session, container } = await setup_sections();
		const arrays = {
			body: PAGE,
			rows: TABLE_ROWS,
			cells: [...TABLE_ROWS, 0, 'cells'],
			outer: OUTER,
			inner: INNER
		};
		const all = () =>
			Object.fromEntries(
				Object.entries(arrays).map(([name, path]) => [name, edges_with_box(container, path)])
			);
		const both = [SHOWN, SHOWN];
		// The playground's table draws no edge markers in its rows of cells
		const gap_only = [
			{ gap: true, marker: false },
			{ gap: true, marker: false }
		];
		const everywhere = { body: both, rows: both, cells: gap_only, outer: both, inner: both };
		expect(all(), 'without a selection').toEqual(everywhere);

		session.selection = caret_in([...TABLE_ROWS, 1, 'cells', 0, 'content']);
		await settle();
		expect(all(), 'the caret in a table cell').toEqual(everywhere);

		session.selection = caret_in([...INNER, 0, 'content']);
		await settle();
		expect(all(), 'the caret in the inner section').toEqual(everywhere);

		session.selection = { type: 'node', path: OUTER, anchor_offset: 1, focus_offset: 1 };
		await settle();
		// The gap holding the node caret shows the caret in place of its marker
		expect(edges_with_box(container, INNER), 'a node caret beside the inner section').toEqual(both);
		expect(edges_with_box(container, PAGE), 'a node caret in the outer section').toEqual(both);
	});

	it('keep to the narrow band at every level, while the top level keeps its size', async () => {
		const { container } = await setup_sections(caret_in([...INNER, 0, 'content']));
		for (const [name, path, last] of [
			['outer', OUTER, 2],
			['inner', INNER, 1]
		] as const) {
			expect(edge(container, path, 0, 'height'), `${name}, leading`).toEqual(NESTED_EDGE);
			expect(edge(container, path, last, 'height'), `${name}, trailing`).toEqual(NESTED_EDGE);
		}
		const top = edge(container, PAGE, 0, 'height');
		expect(top.gap, 'before the table').toBeGreaterThanOrEqual(16);
	});

	/** The seam above the outer section, where its indented leading gap lies on the body's gap. */
	async function seam() {
		const { container } = await setup_sections();
		// An indentation, which is what tells the two lines apart
		element_at(container, OUTER, 'node_array')!.style.paddingLeft = '40px';
		await settle();
		const nested = gap_at(container, OUTER, 0)!
			.querySelector('.svedit-selectable')!
			.getBoundingClientRect();
		const around = gap_at(container, PAGE, 2)!
			.querySelector('.svedit-selectable')!
			.getBoundingClientRect();
		expect(nested.left, 'the nested gap starts at its indentation').toBeGreaterThan(
			around.left + 30
		);
		expect(nested.top, 'the two gaps overlap').toBeLessThan(around.bottom);
		expect(nested.bottom, 'the two gaps overlap').toBeGreaterThan(around.top);
		const y = (Math.max(nested.top, around.top) + Math.min(nested.bottom, around.bottom)) / 2;
		return {
			y,
			right_of_start: nested.left + 20,
			left_of_start: nested.left - 20,
			deeper: `${serialize_path(OUTER)} 0`,
			outer: `${serialize_path(PAGE)} 2`
		};
	}

	it('lands a press on a shared seam in the deeper gap right of the nested array’s start, in the outer one left of it', async () => {
		const { y, right_of_start, left_of_start, deeper, outer } = await seam();
		expect(press(right_of_start, y)).toBe(deeper);
		expect(press(left_of_start, y)).toBe(outer);
	});

	it('lands a second press on the same spot one level out', async () => {
		const { y, right_of_start, deeper, outer } = await seam();
		expect(press(right_of_start, y)).toBe(deeper);
		expect(press(right_of_start, y)).toBe(outer);
	});

	it('keeps a caret in the gap on a double click, where the browser would select a range', async () => {
		const { y, right_of_start: inside } = await seam();
		const target = document.elementFromPoint(inside, y)!.closest('.svedit-selectable')!;
		const mousedown = (detail: number) => {
			const event = new MouseEvent('mousedown', {
				bubbles: true,
				cancelable: true,
				detail,
				clientX: inside,
				clientY: y
			});
			target.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(mousedown(1), 'a single press is the browser’s').toBe(false);
		expect(mousedown(2), 'the second press of a double click').toBe(true);
		const selection = window.getSelection()!;
		expect(selection.isCollapsed).toBe(true);
		expect(target.contains(selection.anchorNode)).toBe(true);
	});

	it('lands in the deepest gap again once the pointer has moved 4px or more', async () => {
		const { y, right_of_start, deeper, outer } = await seam();
		expect(press(right_of_start, y)).toBe(deeper);
		// Less than 4px is still the same spot
		move_pointer(right_of_start + 2, y + 2);
		expect(press(right_of_start, y)).toBe(outer);

		move_pointer(right_of_start + 4, y);
		expect(document.querySelectorAll('[data-sent-to-back]').length).toBe(0);
		expect(press(right_of_start + 4, y)).toBe(deeper);
	});
});
