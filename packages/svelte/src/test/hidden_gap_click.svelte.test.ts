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
import type { Document, DocumentNode, Selection } from '../lib/types.js';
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
			pointerType: 'mouse',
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
			pointerType: 'mouse',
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

/** The caret in the body, and a point in the room above the section's first node. */
async function hidden_gap_scene() {
	const session = make_session();
	const { container } = await render(LabNestingTest, { session });
	await settle();
	const before: Selection = {
		type: 'text',
		path: ['page_1', 'body', 0, 'content'],
		anchor_offset: 0,
		focus_offset: 0
	};
	session.selection = before;
	const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
	section.style.paddingTop = '40px';
	await settle();
	const leading = section.querySelector(':scope > .node-gap.gap-before .svedit-selectable')!;
	const first = find_nodes(section)[0].getBoundingClientRect();
	const x = first.left + first.width / 2;
	const y = first.top - 3;
	const target = document.elementFromPoint(x, y)!;
	const event = (type: string, pointer_type?: string) => {
		const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
		return pointer_type
			? new PointerEvent(type, { ...init, pointerType: pointer_type })
			: new MouseEvent(type, init);
	};
	const landed: Selection = {
		type: 'node',
		path: ['page_1', 'body', 2, 'children'],
		anchor_offset: 0,
		focus_offset: 0
	};
	return { session, leading, target, event, before, landed };
}

describe('a touch in the empty space of an array whose edge gaps are hidden', () => {
	it('moves nothing when the finger goes down and the touch turns into a scroll', async () => {
		const { session, leading, target, event, before } = await hidden_gap_scene();
		const down = event('pointerdown', 'touch');
		target.dispatchEvent(down);
		await settle();
		target.dispatchEvent(event('pointercancel', 'touch'));
		await settle();
		expect(down.defaultPrevented).toBe(false);
		expect(session.selection).toEqual(before);
		expect(leading.getBoundingClientRect().height).toBe(0);
	});

	it('lands in the gap once the touch is a tap', async () => {
		const { session, leading, target, event, before, landed } = await hidden_gap_scene();
		target.dispatchEvent(event('pointerdown', 'touch'));
		await settle();
		target.dispatchEvent(event('pointerup', 'touch'));
		await settle();
		expect(session.selection, 'not before the mousedown of the tap').toEqual(before);
		const mouse = event('mousedown');
		target.dispatchEvent(mouse);
		await settle();
		expect(mouse.defaultPrevented).toBe(true);
		expect(session.selection).toEqual(landed);
		expect(leading.getBoundingClientRect().height).toBeGreaterThan(0);
	});
});

describe('a pen in the empty space of an array whose edge gaps are hidden', () => {
	it('moves nothing when the pen goes down and the press turns into a scroll', async () => {
		const { session, leading, target, event, before } = await hidden_gap_scene();
		target.dispatchEvent(event('pointerdown', 'pen'));
		target.dispatchEvent(event('mousedown'));
		await settle();
		expect(session.selection, 'on pointerdown').toEqual(before);
		target.dispatchEvent(event('pointercancel', 'pen'));
		await settle();
		expect(session.selection).toEqual(before);
		expect(leading.getBoundingClientRect().height).toBe(0);
	});

	it('lands in the gap once the pen lifts, its mousedown having come first', async () => {
		const { session, leading, target, event, before, landed } = await hidden_gap_scene();
		target.dispatchEvent(event('pointerdown', 'pen'));
		target.dispatchEvent(event('mousedown'));
		await settle();
		expect(session.selection, 'not before the pointerup').toEqual(before);
		target.dispatchEvent(event('pointerup', 'pen'));
		await settle();
		expect(session.selection).toEqual(landed);
		expect(leading.getBoundingClientRect().height).toBeGreaterThan(0);
	});

	it('lands in the gap on the mousedown that follows the pointerup', async () => {
		const { session, target, event, before, landed } = await hidden_gap_scene();
		target.dispatchEvent(event('pointerdown', 'pen'));
		target.dispatchEvent(event('pointerup', 'pen'));
		await settle();
		expect(session.selection, 'not before the mousedown').toEqual(before);
		const mouse = event('mousedown');
		target.dispatchEvent(mouse);
		await settle();
		expect(mouse.defaultPrevented).toBe(true);
		expect(session.selection).toEqual(landed);
	});
});

describe('a hit test that throws', () => {
	it('puts the arrays it made active back', async () => {
		const { session, leading, target, event, before } = await hidden_gap_scene();
		// The error reaches the window, where the test runner would count it
		const swallow = (error: Event) => {
			error.preventDefault();
			error.stopImmediatePropagation();
		};
		window.addEventListener('error', swallow, true);
		window.addEventListener('unhandledrejection', swallow, true);
		const element_from_point = document.elementFromPoint;
		document.elementFromPoint = () => {
			throw new Error('hit test failed');
		};
		try {
			target.dispatchEvent(event('pointerdown', 'mouse'));
			await settle();
		} finally {
			document.elementFromPoint = element_from_point;
			window.removeEventListener('error', swallow, true);
			window.removeEventListener('unhandledrejection', swallow, true);
		}
		expect(session.selection).toEqual(before);
		expect(leading.getBoundingClientRect().height).toBe(0);
	});
});
