/**
 * An array inside another that flows the same way shows its edge gaps only
 * while it is active. A click in its empty space still lands in the gap
 * there, in one click: the pointer down activates the array under it,
 * renders its gaps and hit-tests the same point (Svedit,
 * land_in_hidden_gap).
 */
import { describe, it, expect } from 'vitest';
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
	target.dispatchEvent(new PointerEvent('pointerdown', init));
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
