/**
 * A row array whose nodes each take a whole row has no gap between its
 * first two nodes to measure. Its wrap and trailing markers take the minimum
 * gap and sit clear of the node, not on its edge as in a zero-gap grid
 * (NodeArrayProperty, the array's flow).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { page } from 'vitest/browser';
import { createElement } from 'react';
import { nesting_wrap_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import { NestingStage } from './testing_components/NestingFixture.js';
import { find_marker, find_nodes, make_nesting_session, settle_grid } from './test_utils.js';

describe('a row array with one node per row', () => {
	it('keeps its wrap and trailing markers clear of the nodes', async () => {
		// Wider than the stage: a marker is pulled back inside the page.
		await page.viewport(1024, 768);
		try {
			const session = make_nesting_session(nesting_wrap_doc(1));
			const { container } = await render(createElement(NestingStage, { session }));
			await settle_grid();
			const array = container.querySelector<HTMLElement>('[data-array-id="wrap_1__tiles"]')!;
			const node_end = Math.max(
				...find_nodes(array).map((node) => node.getBoundingClientRect().right)
			);
			// After the first and the second node (wraps) and after the last one.
			const marker_starts = [1, 2, 3].map(
				(offset) => find_marker(array, offset)!.getBoundingClientRect().left - node_end
			);
			for (const start of marker_starts) expect(start).toBeCloseTo(0, 0);
		} finally {
			await page.viewport(414, 896);
		}
	});
});
