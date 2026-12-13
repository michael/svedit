/**
 * An array inside another that flows the same way shows its edge gaps only
 * while it is active. A click in its empty space still lands in the gap
 * there, in one click: the pointer down activates the array under it,
 * renders its gaps and hit-tests the same point (Svedit,
 * land_in_hidden_gap).
 */
import { describe, it, expect } from 'vitest';
import type { Selection } from '../lib/types.js';
import { render } from 'vitest-browser-vue';
import { nesting_section_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import NestingStage from './testing_components/NestingStage.vue';
import { make_nesting_session } from './nesting_session.js';
import { find_nodes, settle } from './test_utils.js';

/** Two texts, then a section holding two texts. */
const make_session = () => make_nesting_session(nesting_section_doc());

/** A press at a point: the pointer down, then the mouse down that follows it. */
async function press(target: Element, x: number, y: number) {
	const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
	target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' }));
	// A script-dispatched pair runs no microtasks in between, a real press does
	await settle();
	const mouse = new MouseEvent('mousedown', init);
	target.dispatchEvent(mouse);
	await settle();
	return mouse;
}

describe('a click in the empty space of an array whose edge gaps are hidden', () => {
	it('lands in the gap under the pointer, in one click', async () => {
		const session = make_session();
		const { container } = await render(NestingStage, { props: { session } });
		await settle();
		// The caret in the body: the section's edge gaps have no box.
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
		// Room above the section's first text that belongs to its array.
		section.style.paddingTop = '40px';
		await settle();
		const leading = section.querySelector<HTMLElement>(':scope > .node-gap.gap-before')!;
		expect(leading.querySelector('.svedit-selectable')!.getBoundingClientRect().height).toBe(0);

		const first = find_nodes(section)[0].getBoundingClientRect();
		const x = first.left + first.width / 2;
		const y = first.top - 3;
		const target = document.elementFromPoint(x, y)!;
		expect(target, 'the space belongs to the section array').toBe(section);

		const event = await press(target, x, y);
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
		const { container } = await render(NestingStage, { props: { session } });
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
		const event = await press(target, x, y);
		expect(event.defaultPrevented).toBe(false);
		expect(session.selection?.type).toBe('text');
	});
});

/** The caret in the body, and a point in the room above the section's first node. */
async function hidden_gap_scene() {
	const session = make_session();
	const { container } = await render(NestingStage, { props: { session } });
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
	// The browser sends the mousedown of a tap right after its pointerup,
	// with no more than a microtask checkpoint between the two
	it.each(['at once', 'after the microtasks'])(
		'lands in the gap when the mousedown of the tap follows %s',
		async (gap) => {
			const { session, target, event, landed } = await hidden_gap_scene();
			target.dispatchEvent(event('pointerdown', 'touch'));
			target.dispatchEvent(event('pointerup', 'touch'));
			if (gap !== 'at once') await Promise.resolve();
			const mouse = event('mousedown');
			target.dispatchEvent(mouse);
			expect(mouse.defaultPrevented).toBe(true);
			await settle();
			expect(session.selection).toEqual(landed);
		}
	);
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

describe('a press and another session', () => {
	async function scene() {
		const session = make_session();
		const next_session = make_session();
		const { container, rerender } = await render(NestingStage, { props: { session } });
		await settle();
		const section = container.querySelector<HTMLElement>('[data-array-id="sec_1__children"]')!;
		section.style.paddingTop = '40px';
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		const first = find_nodes(section)[0].getBoundingClientRect();
		const x = first.left + first.width / 2;
		const y = first.top - 3;
		const init = { bubbles: true, cancelable: true, clientX: x, clientY: y, button: 0 };
		const target = document.elementFromPoint(x, y)!;
		return { next_session, rerender, target, init };
	}

	it('lands nowhere when the session arrives in the render the press waits for', async () => {
		const { next_session, rerender, target, init } = await scene();
		target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' }));
		void rerender({ session: next_session });
		await settle();
		expect(next_session.selection).toBe(null);
	});

	it('lands nowhere when the session arrives between the pointerup and the mousedown of a tap', async () => {
		const { next_session, rerender, target, init } = await scene();
		target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'touch' }));
		target.dispatchEvent(new PointerEvent('pointerup', { ...init, pointerType: 'touch' }));
		await settle();
		await rerender({ session: next_session });
		await settle();
		const mouse = new MouseEvent('mousedown', init);
		(target.isConnected ? target : document.querySelector('.svedit-canvas')!).dispatchEvent(mouse);
		await settle();
		expect(next_session.selection).toBe(null);
	});
});
