/**
 * A row array whose nodes each take a whole row has no gap between its
 * first two nodes to measure. Its wrap and trailing markers take the minimum
 * gap and sit clear of the node, not on its edge as in a zero-gap grid
 * (NodeArrayProperty.svelte, the array's flow).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { arr, find_marker, find_nodes, settle_grid, t } from './test_utils.js';

function make_session(columns: number) {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const cells = [1, 2, 3].map((n) => add({ id: `cell_${n}`, type: 'cell', content: t(`${n}`) }));
	const wrap = add({ id: 'wrap_1', type: 'wrap', columns, cells: arr(cells) });
	add({ id: 'page_1', type: 'playground', body: arr([wrap]) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

describe('a row array with one node per row', () => {
	it('keeps its wrap and trailing markers clear of the nodes', async () => {
		// Wider than the stage: a marker is pulled back inside the page.
		await page.viewport(1024, 768);
		try {
			const session = make_session(1);
			const { container } = await render(LabNestingTest, { session });
			await settle_grid();
			const array = container.querySelector<HTMLElement>('[data-array-id="wrap_1__cells"]')!;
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
