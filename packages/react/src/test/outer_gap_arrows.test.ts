import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { userEvent } from 'vitest/browser';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_story_session } from './test_utils.js';
import { gap_array_of, gap_offset_of } from '@svedit/demo-shared/src/test_dom.js';

/**
 * Arrow keys in the first or last node gap have nowhere to go, so the caret
 * stays in the gap. The markup must not offer the browser another caret stop
 * there: the gap markers after the last gap once did, and the caret got stuck
 * in the node array element, where no selection maps.
 */
describe('arrow keys at the outer node gaps', () => {
	const cases = [
		{ key: 'ArrowRight', offset: 1 },
		{ key: 'ArrowDown', offset: 1 },
		{ key: 'ArrowLeft', offset: 0 },
		{ key: 'ArrowUp', offset: 0 }
	];
	for (const { key, offset } of cases) {
		it(`${key} in gap ${offset} keeps the caret in the gap`, async () => {
			const session = make_story_session(1);
			const { container } = await render(createElement(SveditTest, { session }));
			await settle();
			(container.querySelector('.svedit-canvas') as HTMLElement).focus();
			const selection = {
				type: 'node' as const,
				path: ['page_1', 'body'],
				anchor_offset: offset,
				focus_offset: offset
			};
			session.selection = selection;
			await settle();

			for (let i = 0; i < 2; i++) {
				await userEvent.keyboard(`{${key}}`);
				await settle();
				expect(session.selection).toEqual(selection);
				const anchor = window.getSelection()!.anchorNode!;
				const anchor_el = anchor instanceof Element ? anchor : anchor.parentElement!;
				expect(anchor_el.classList.contains('svedit-selectable')).toBe(true);
				expect(gap_array_of(anchor_el)).toBe('page_1__body');
				expect(gap_offset_of(anchor_el)).toBe(offset);
			}
		});
	}
});
