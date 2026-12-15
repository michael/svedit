/**
 * A gap between two nodes of an array is positioned wherever the selection
 * is, beside the node that holds the selection too: the edge gaps of the
 * array inside that node keep to a narrow band on the same seam (NodeGap,
 * "Which gaps show").
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { nesting_section_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import type { Selection } from '../lib/types.js';
import { NestingStage } from './testing_components/NestingFixture.js';
import {
	find_first_gap,
	find_last_gap,
	find_mid_gap,
	make_nesting_session,
	settle
} from './test_utils.js';

/** Two texts, a section holding two texts, then a text. */
const make_session = () => make_nesting_session(nesting_section_doc(true));

const caret = (path: Selection['path']): Selection => ({
	type: 'text',
	path,
	anchor_offset: 0,
	focus_offset: 0
});

/** Which gaps between two nodes of the array are positioned, by the index of the node after them. */
function mid_gaps(container: Element, array_id: string, count: number) {
	const array = container.querySelector<HTMLElement>(`[data-array-id="${array_id}"]`)!;
	const positioned: number[] = [];
	for (let index = 1; index < count; index++) {
		if (find_mid_gap(array, index)!.classList.contains('positioned')) positioned.push(index);
	}
	return positioned;
}

describe('gaps between two nodes', () => {
	it('show without a selection, in a nested array too', async () => {
		const session = make_session();
		const { container } = await render(createElement(NestingStage, { session }));
		await settle();
		expect(session.selection).toBeNull();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
	});

	it('stay while the caret is in another node of the array', async () => {
		const session = make_session();
		const { container } = await render(createElement(NestingStage, { session }));
		await settle();
		// The section's own gap stays although the section holds no selection.
		session.selection = caret(['page_1', 'body', 0, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
	});

	it('stay on both sides of the node that holds the selection', async () => {
		const session = make_session();
		const { container } = await render(createElement(NestingStage, { session }));
		await settle();
		// The caret inside the section: the body's gaps beside the section
		// share their seams with the section's edge gaps, and both show.
		session.selection = caret(['page_1', 'body', 2, 'children', 0, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
		const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
		const body = container.querySelector<HTMLElement>('[data-array-id="page_1__body"]')!;
		const has_box = (gap: Element | null) => {
			const box = gap!.querySelector('.svedit-selectable')!.getBoundingClientRect();
			return box.width > 0 && box.height > 0;
		};
		expect(has_box(find_mid_gap(body, 2)), 'before the section').toBe(true);
		expect(has_box(find_mid_gap(body, 3)), 'after the section').toBe(true);
		expect(has_box(find_first_gap(section)), 'the section leading edge').toBe(true);
		expect(has_box(find_last_gap(section)), 'the section trailing edge').toBe(true);

		// And when the selection leaves the section.
		session.selection = caret(['page_1', 'body', 3, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(has_box(find_first_gap(section)), 'the section leading edge').toBe(true);
		expect(has_box(find_last_gap(section)), 'the section trailing edge').toBe(true);
	});
});
