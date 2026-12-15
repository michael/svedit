/**
 * Which gaps show in arrays nested in each other: all of them, wherever
 * the selection is (NodeGap, "Which gaps show"; "Where arrays nest" in
 * docs/insertion-geometry.md). The test document: a column of two stories,
 * each with a row of buttons, and a list, a column of list items.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-vue';
import SveditTest from './testing_components/SveditTest.vue';
import create_test_session from './create_test_session.js';
import { settle } from './test_utils.js';
import { element_at, gap_at, marker_at } from '@svedit/demo-shared/src/test_dom.js';
import type { DocumentPath, Selection } from '../lib/types.js';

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
	const { container, unmount } = await render(SveditTest, { props: { session } });
	container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
	session.selection = selection;
	await settle();
	return { session, container: container as HTMLElement, unmount };
}

const has_box = (el: Element | null | undefined) => {
	const rect = el?.getBoundingClientRect();
	return rect !== undefined && rect.width > 0 && rect.height > 0;
};

/** Whether the gap at an offset has a box, and whether its marker does. */
function shown(container: HTMLElement, path: DocumentPath, offset: number) {
	const selectable = gap_at(container, path, offset)?.querySelector('.svedit-selectable');
	expect(selectable, `gap ${path.join('.')} ${offset}`).toBeTruthy();
	return { gap: has_box(selectable), marker: has_box(marker_at(container, path, offset)) };
}
const SHOWN = { gap: true, marker: true };

/**
 * An edge gap and its marker: how far each reaches along its array's flow
 * (the height in a column, the width in a row).
 */
function edge(
	container: HTMLElement,
	path: DocumentPath,
	offset: number,
	axis: 'width' | 'height' = 'height'
) {
	const marker = marker_at(container, path, offset)!;
	const selectable = gap_at(container, path, offset)!.querySelector('.svedit-selectable')!;
	return {
		gap: Math.round(selectable.getBoundingClientRect()[axis]),
		marker: Math.round(marker.getBoundingClientRect()[axis])
	};
}
// The band of a nested edge (--node-caret-nested-edge-gap)
const NESTED = { gap: 8, marker: 8 };

describe('gaps of nested arrays', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('shows the top-level gaps and every gap between two nodes while nothing is selected', async () => {
		const { container } = await setup();
		for (let offset = 0; offset <= 3; offset++) {
			expect(shown(container, BODY, offset), `body ${offset}`).toEqual(SHOWN);
		}
		expect(shown(container, LIST, 1), 'between two list items').toEqual(SHOWN);
	});

	it('shows the edge gaps of every array wherever the selection is', async () => {
		for (const [name, selection] of [
			['no selection', null],
			['a caret in the list', caret_in([...LIST, 0, 'content'])],
			['a caret in the buttons', caret_in([...BUTTONS, 0, 'content'])]
		] as const) {
			const { container, unmount } = await setup(selection);
			// The list is a column in the body's column, the buttons are a row in it
			expect(shown(container, LIST, 0), `${name}: before the first list item`).toEqual(SHOWN);
			expect(shown(container, LIST, 2), `${name}: after the last list item`).toEqual(SHOWN);
			expect(shown(container, BUTTONS, 0), `${name}: before the first button`).toEqual(SHOWN);
			expect(shown(container, BUTTONS, 1), `${name}: after the last button`).toEqual(SHOWN);
			unmount();
		}
	});

	it('keeps the outer gaps beside the node that holds the caret', async () => {
		const { container } = await setup(caret_in([...LIST, 0, 'content']));
		// The body flows the same way as the list, which holds the caret
		expect(shown(container, BODY, 2), 'before the list').toEqual(SHOWN);
		expect(shown(container, BODY, 3), 'after the list').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'between the stories').toEqual(SHOWN);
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

	it('keeps a nested edge gap to a narrow band, wherever the caret is', async () => {
		for (const selection of [null, caret_in([...LIST, 0, 'content'])]) {
			const { container, unmount } = await setup(selection);
			// The list is a column in the body's column
			expect(edge(container, LIST, 0), 'before the first list item').toEqual(NESTED);
			expect(edge(container, LIST, 2), 'after the last list item').toEqual(NESTED);
			// A top-level edge keeps the default size
			const top = edge(container, BODY, 0);
			expect(top.gap, 'the default edge gap').toBe(24);
			expect(top.marker).toBeGreaterThanOrEqual(16);
			// The buttons are a row in the body's column: their edges share no
			// seam with a gap of the body
			const across = edge(container, BUTTONS, 0, 'width');
			expect(across.gap, 'before the first button').toBeGreaterThanOrEqual(16);
			expect(across.marker, 'before the first button').toBeGreaterThanOrEqual(16);
			unmount();
		}
	});

	it('follows an array that turns from a row into a column', async () => {
		const { container } = await setup();
		const buttons = element_at(container, BUTTONS, 'node_array') as HTMLElement;
		const as_row = edge(container, BUTTONS, 0, 'width');
		expect(as_row.gap, 'a row in a column').toBeGreaterThanOrEqual(16);
		expect(as_row.marker, 'a row in a column').toBeGreaterThanOrEqual(16);

		// As a breakpoint would: the buttons stack, so their edges share
		// their seams with the body's gaps beside the story
		buttons.style.setProperty('--row', '0');
		buttons.style.flexDirection = 'column';
		await settle();
		expect(edge(container, BUTTONS, 0), 'a column in a column').toEqual(NESTED);
		expect(shown(container, BODY, 0), 'before the story').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'after the story').toEqual(SHOWN);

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
