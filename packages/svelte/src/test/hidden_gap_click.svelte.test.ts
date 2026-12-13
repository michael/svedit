/**
 * An array inside another that flows the same way shows its edge gaps only
 * while it is active. A click in its empty space still lands in the gap
 * there, in one click: the pointer down activates the array under it,
 * renders its gaps and hit-tests the same point (Svedit.svelte,
 * hidden_gap_selection).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { arr, find_nodes, settle, t } from './test_utils.js';

/** Two paragraphs, then a section holding two paragraphs. */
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
		add({ id: 'sec_1', type: 'section', children: arr(children) })
	];
	add({ id: 'page_1', type: 'playground', body: arr(body) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

describe('a click in the empty space of an array whose edge gaps are hidden', () => {
	it('lands in the gap under the pointer, in one click', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		// The caret in the body: the section's edge gaps have no box.
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
		// Room above the section's first paragraph that belongs to its array.
		section.style.paddingTop = '40px';
		await settle();
		const leading = section.querySelector<HTMLElement>(':scope > .node-gap.gap-before')!;
		expect(leading.querySelector('.svedit-selectable')!.getBoundingClientRect().height).toBe(0);

		const first = find_nodes(section)[0].getBoundingClientRect();
		const x = first.left + first.width / 2;
		const y = first.top - 3;
		const target = document.elementFromPoint(x, y)!;
		expect(target, 'the space belongs to the section array').toBe(section);

		const event = new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
			clientX: x,
			clientY: y,
			button: 0
		});
		target.dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(true);
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body', 2, 'children'],
			anchor_offset: 0,
			focus_offset: 0
		});
		expect(
			leading.querySelector('.svedit-selectable')!.getBoundingClientRect().height
		).toBeGreaterThan(0);
	});

	it('leaves a click where no gap lies to the browser', async () => {
		const session = make_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 2, 'children', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		const body = container.querySelector<HTMLElement>(
			'[data-type="node_array"][data-array-id$="__body"]'
		)!;
		// The body's padding far to the left of the blocks: no gap reaches it.
		const box = body.getBoundingClientRect();
		const first = find_nodes(body)[0].getBoundingClientRect();
		const x = box.left + 2;
		const y = first.top + first.height / 2;
		const target = document.elementFromPoint(x, y)!;
		const event = new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
			clientX: x,
			clientY: y,
			button: 0
		});
		target.dispatchEvent(event);
		await settle();
		expect(event.defaultPrevented).toBe(false);
		expect(session.selection?.type).toBe('text');
	});
});
