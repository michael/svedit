/**
 * A text selection across nodes includes the gaps between them. A gap paints
 * no selection colour, so its line break does not show as a block beside the
 * nodes (NodeGap).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { nesting_texts_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import { NestingStage } from './testing_components/NestingFixture.js';
import {
	find_body_array,
	find_mid_gap,
	make_nesting_session,
	selectable_of,
	settle
} from './test_utils.js';

const transparent = 'rgba(0, 0, 0, 0)';
const selection_colour = (el: Element) => getComputedStyle(el, '::selection').backgroundColor;

describe('a text selection across nodes', () => {
	it('paints on the text and not in the gaps', async () => {
		const session = make_nesting_session(nesting_texts_doc());
		const { container } = await render(createElement(NestingStage, { session }));
		await settle();
		const body = find_body_array(container)!;
		const gap = selectable_of(find_mid_gap(body, 1))!;
		expect(selection_colour(gap)).toBe(transparent);
		expect(selection_colour(gap.querySelector('br')!)).toBe(transparent);
		expect(selection_colour(container.querySelector('[data-type="text"]')!)).not.toBe(transparent);
	});
});
