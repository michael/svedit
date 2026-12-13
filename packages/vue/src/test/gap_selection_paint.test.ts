/**
 * A text selection across nodes includes the gaps between them. A gap paints
 * no selection colour, so its line break does not show as a block beside the
 * nodes (NodeGap).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-vue';
import { nesting_texts_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import NestingStage from './testing_components/NestingStage.vue';
import { make_nesting_session } from './nesting_session.js';
import { find_mid_gap, selectable_of, settle } from './test_utils.js';

const transparent = 'rgba(0, 0, 0, 0)';
const selection_colour = (el: Element) => getComputedStyle(el, '::selection').backgroundColor;

describe('a text selection across nodes', () => {
	it('paints on the text and not in the gaps', async () => {
		const session = make_nesting_session(nesting_texts_doc());
		const { container } = await render(NestingStage, { props: { session } });
		await settle();
		const body = container.querySelector<HTMLElement>(
			'[data-type="node_array"][data-array-id="page_1__body"]'
		)!;
		const gap = selectable_of(find_mid_gap(body, 1))!;
		expect(selection_colour(gap)).toBe(transparent);
		expect(selection_colour(gap.querySelector('br')!)).toBe(transparent);
		expect(selection_colour(container.querySelector('[data-type="text"]')!)).not.toBe(transparent);
	});
});
