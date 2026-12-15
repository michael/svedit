/**
 * A gap between two nodes of an array is positioned wherever the selection
 * is, also while one of its two nodes holds the selection (NodeGap.svelte,
 * "Which gaps show").
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode, Selection } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { arr, find_mid_gap, settle, t } from './test_utils.js';

/** Two paragraphs, a section holding two paragraphs, then a paragraph. */
function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const children = ['p_a', 'p_b'].map((id) =>
		add({ id, type: 'paragraph', content: t(`Inside ${id}`) })
	);
	const body = [
		add({ id: 'p_1', type: 'paragraph', content: t('First.') }),
		add({ id: 'p_2', type: 'paragraph', content: t('Second.') }),
		add({ id: 'sec_1', type: 'section', children: arr(children) }),
		add({ id: 'p_3', type: 'paragraph', content: t('Last.') })
	];
	add({ id: 'page_1', type: 'playground', body: arr(body) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

const caret = (path: Selection['path']): Selection => ({
	type: 'text',
	path,
	anchor_offset: 0,
	focus_offset: 0
});

/** Which gaps between two nodes of the array are positioned, by the index of the node after them. */
function mid_gaps(container: HTMLElement, array_id: string, count: number) {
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
		const { container } = await render(LabNestingTest, { session });
		await settle();
		expect(session.selection).toBeNull();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
	});

	it('stay while the caret is in another node of the array', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		// The section's own gap stays although the section holds no selection.
		session.selection = caret(['page_1', 'body', 0, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
	});

	it('stay on both sides of the node that holds the selection', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
		const section_edges = () =>
			section.querySelectorAll(':scope > .node-gap.positioned:is(.gap-before, .last)').length;
		expect(section_edges(), 'without a selection').toBe(2);
		// The caret inside the section: the body's gaps beside the section
		// share their seams with the section's edge gaps, and both stay.
		session.selection = caret(['page_1', 'body', 2, 'children', 0, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(mid_gaps(container, 'sec_1__children', 2)).toEqual([1]);
		expect(section_edges()).toBe(2);
		for (const index of [2, 3]) {
			const box = find_mid_gap(container.querySelector('[data-array-id="page_1__body"]')!, index)!
				.querySelector('.svedit-selectable')!
				.getBoundingClientRect();
			expect(box.height, `the body's gap ${index} has a box`).toBeGreaterThan(0);
		}

		session.selection = caret(['page_1', 'body', 3, 'content']);
		await settle();
		expect(mid_gaps(container, 'page_1__body', 4)).toEqual([1, 2, 3]);
		expect(section_edges()).toBe(2);
	});
});
