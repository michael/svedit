/**
 * A text selection across nodes includes the gaps between them. A gap paints
 * no selection colour, so its line break does not show as a block beside the
 * nodes (NodeGap.svelte).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { arr, find_body_array, find_mid_gap, selectable_of, settle, t } from './test_utils.js';

function make_session() {
	const nodes: Record<string, DocumentNode> = {};
	for (const id of ['p_1', 'p_2']) nodes[id] = { id, type: 'paragraph', content: t(`Text ${id}`) };
	nodes.page_1 = { id: 'page_1', type: 'playground', body: arr(['p_1', 'p_2']) };
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

const transparent = 'rgba(0, 0, 0, 0)';
const selection_colour = (el: Element) => getComputedStyle(el, '::selection').backgroundColor;

describe('a text selection across nodes', () => {
	it('paints on the text and not in the gaps', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const body = find_body_array(container)!;
		const gap = selectable_of(find_mid_gap(body, 1))!;
		expect(selection_colour(gap)).toBe(transparent);
		expect(selection_colour(gap.querySelector('br')!)).toBe(transparent);
		expect(selection_colour(container.querySelector('[data-type="text"]')!)).not.toBe(transparent);
	});
});
