/**
 * Which gaps show in arrays nested in each other: all of them, wherever
 * the selection is (NodeGap, "Which gaps show"; "Where arrays nest" in
 * docs/insertion-geometry.md). The test document: a column of two stories,
 * each with a row of buttons, and a list, a column of list items.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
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
	const { container, unmount } = await render(createElement(SveditTest, { session }));
	container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
	session.selection = selection;
	await settle();
	return { session, container: container as HTMLElement, unmount };
}

/** Whether the gap at an offset has a box, and whether its marker shows. */
function shown(container: HTMLElement, path: DocumentPath, offset: number) {
	const selectable = gap_at(container, path, offset)?.querySelector('.svedit-selectable');
	expect(selectable, `gap ${path.join('.')} ${offset}`).toBeTruthy();
	const box = selectable!.getBoundingClientRect();
	const marker = marker_at(container, path, offset);
	return {
		gap: box.width > 0 && box.height > 0,
		marker: !!marker && getComputedStyle(marker).display !== 'none'
	};
}
const SHOWN = { gap: true, marker: true };

/**
 * The size of an edge gap's hit area and of its marker along its array's
 * flow (the height in a column, the width in a row).
 */
function edge(container: HTMLElement, path: DocumentPath, offset: number, flow: 'column' | 'row') {
	const box = gap_at(container, path, offset)!
		.querySelector('.svedit-selectable')!
		.getBoundingClientRect();
	const marker = marker_at(container, path, offset)!.getBoundingClientRect();
	return {
		gap: Math.round(flow === 'column' ? box.height : box.width),
		marker: Math.round(flow === 'column' ? marker.height : marker.width)
	};
}
// --node-caret-nested-edge-gap
const NESTED_EDGE = { gap: 8, marker: 8 };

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

	it('shows the edge gaps of nested arrays while nothing is selected', async () => {
		const { container } = await setup();
		// The list is a column in the body's column
		expect(shown(container, LIST, 0), 'before the first list item').toEqual(SHOWN);
		expect(shown(container, LIST, 2), 'after the last list item').toEqual(SHOWN);
		// The buttons are a row in the body's column
		expect(shown(container, BUTTONS, 0), 'before the first button').toEqual(SHOWN);
		expect(shown(container, BUTTONS, 1), 'after the last button').toEqual(SHOWN);
	});

	it('keeps every gap while a nested array holds the caret, those beside the node holding it too', async () => {
		const { session, container } = await setup(caret_in([...LIST, 0, 'content']));
		const all_shown = (when: string) => {
			for (let offset = 0; offset <= 3; offset++) {
				expect(shown(container, BODY, offset), `body ${offset}, ${when}`).toEqual(SHOWN);
			}
			for (let offset = 0; offset <= 2; offset++) {
				expect(shown(container, LIST, offset), `list ${offset}, ${when}`).toEqual(SHOWN);
			}
			for (let offset = 0; offset <= 1; offset++) {
				expect(shown(container, BUTTONS, offset), `buttons ${offset}, ${when}`).toEqual(SHOWN);
			}
		};
		// The body's gaps before and after the list are beside the node that
		// holds the caret, on the seams of the list's own edge gaps
		all_shown('caret in the list');
		session.selection = caret_in([...BUTTONS, 0, 'content']);
		await settle();
		all_shown('caret in the buttons');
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
		const { session, container } = await setup();
		const edges = () => ({
			list: [edge(container, LIST, 0, 'column'), edge(container, LIST, 2, 'column')],
			body: [edge(container, BODY, 0, 'column'), edge(container, BODY, 3, 'column')],
			buttons: [edge(container, BUTTONS, 0, 'row'), edge(container, BUTTONS, 1, 'row')]
		});
		const check = (when: string) => {
			const { list, body, buttons } = edges();
			// A column in the body's column: its edges share their seams
			expect(list, `list, ${when}`).toEqual([NESTED_EDGE, NESTED_EDGE]);
			// Nothing encloses the body, and no row encloses the buttons
			for (const [name, top_level] of Object.entries({ body, buttons })) {
				for (const { gap, marker } of top_level) {
					expect(gap, `${name}, ${when}`).toBeGreaterThanOrEqual(16);
					expect(marker, `${name}, ${when}`).toBeGreaterThanOrEqual(16);
				}
			}
		};
		check('nothing selected');
		const before = edges();
		// The caret is in a text, so no marker is the active one
		session.selection = caret_in([...LIST, 0, 'content']);
		await settle();
		check('caret in the list');
		expect(edges(), 'the selection changes no edge').toEqual(before);
	});

	it('follows an array that turns from a row into a column', async () => {
		const { container } = await setup(caret_in([...BUTTONS, 0, 'content']));
		const buttons = element_at(container, BUTTONS, 'node_array') as HTMLElement;
		const frames = async () => {
			for (let frame = 0; frame < 4; frame++) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
			await settle();
		};
		const as_row = [edge(container, BUTTONS, 0, 'row'), edge(container, BUTTONS, 1, 'row')];
		for (const { gap, marker } of as_row) {
			expect(gap, 'a row in a column').toBeGreaterThanOrEqual(16);
			expect(marker, 'a row in a column').toBeGreaterThanOrEqual(16);
		}

		// As a breakpoint would: the buttons stack, a column in the body's
		// column, so their edges share their seams with the body's gaps
		buttons.style.setProperty('--row', '0');
		buttons.style.flexDirection = 'column';
		await frames();
		expect([edge(container, BUTTONS, 0, 'column'), edge(container, BUTTONS, 1, 'column')]).toEqual([
			NESTED_EDGE,
			NESTED_EDGE
		]);
		// The body's gaps beside the story that holds the caret stay
		expect(shown(container, BODY, 0), 'before the story').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'after the story').toEqual(SHOWN);

		// And back, without a resize of the array
		buttons.style.setProperty('--row', '1');
		buttons.style.flexDirection = 'row';
		await frames();
		expect([edge(container, BUTTONS, 0, 'row'), edge(container, BUTTONS, 1, 'row')]).toEqual(
			as_row
		);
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
