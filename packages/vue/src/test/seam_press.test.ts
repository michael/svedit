/**
 * Where an edge gap of a nested array and a gap of the array around it lie
 * on the same seam, both show, and a press takes the deepest gap under it
 * ("Where arrays nest" in docs/insertion-geometry.md). A gap starts at its
 * own array's edge, so left of a nested array's indentation only the outer
 * gap is there. A press sends its gap to the back, so a second press on the
 * same spot reaches the gap below, until the pointer moves away.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-vue';
import { nesting_section_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import { element_at, gap_array_of, gap_offset_of } from '@svedit/demo-shared/src/test_dom.js';
import { serialize_path } from '@svedit/core';
import type { DocumentPath } from '../lib/types.js';
import NestingStage from './testing_components/NestingStage.vue';
import { make_nesting_session } from './nesting_session.js';
import { settle } from './test_utils.js';

const BODY: DocumentPath = ['page_1', 'body'];
const SECTION: DocumentPath = [...BODY, 2, 'children'];

/** The gap a press at the point would take. */
function gap_under(x: number, y: number) {
	const el = document.elementFromPoint(x, y);
	return { array: gap_array_of(el), offset: gap_offset_of(el) };
}
const gap = (path: DocumentPath, offset: number) => ({ array: serialize_path(path), offset });

/** The pointer down of a press on whatever is under the point. */
function press(x: number, y: number) {
	document.elementFromPoint(x, y)!.dispatchEvent(
		new PointerEvent('pointerdown', {
			bubbles: true,
			cancelable: true,
			pointerType: 'mouse',
			button: 0,
			clientX: x,
			clientY: y
		})
	);
}
function move_to(x: number, y: number) {
	document.dispatchEvent(
		new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: x, clientY: y })
	);
}

/**
 * Two texts, a section holding two texts, then a text. The section is
 * indented, so its lines start right of the body's.
 */
async function scene() {
	const session = make_nesting_session(nesting_section_doc(true));
	const { container } = await render(NestingStage, { props: { session } });
	await settle();
	const section = element_at(container, SECTION, 'node_array')!;
	section.style.paddingLeft = '40px';
	await settle();
	const first = element_at(container, [...SECTION, 0], 'node')!.getBoundingClientRect();
	const last = element_at(container, [...SECTION, 1], 'node')!.getBoundingClientRect();
	return {
		session,
		container,
		// Right of the section's start, and left of it in its indentation
		inside: first.left + 20,
		outside: first.left - 20,
		// In the band the section's edge gaps keep to
		above: first.top - 3,
		below: last.bottom + 3
	};
}

describe('a press on a seam two arrays share', () => {
	it('lands in the deeper gap right of the nested array’s start, and in the outer one left of it', async () => {
		const { inside, outside, above, below } = await scene();
		expect(gap_under(inside, above), 'above, inside').toEqual(gap(SECTION, 0));
		expect(gap_under(outside, above), 'above, outside').toEqual(gap(BODY, 2));
		expect(gap_under(inside, below), 'below, inside').toEqual(gap(SECTION, 2));
		expect(gap_under(outside, below), 'below, outside').toEqual(gap(BODY, 3));
	});

	it('lands one level out when the same spot is pressed again', async () => {
		const { inside, above } = await scene();
		expect(gap_under(inside, above)).toEqual(gap(SECTION, 0));
		press(inside, above);
		expect(gap_under(inside, above), 'the second press').toEqual(gap(BODY, 2));
	});

	it('keeps a caret in the gap on a double click, where the browser would select a range', async () => {
		const { inside, above: y } = await scene();
		const target = document.elementFromPoint(inside, y)!.closest('.svedit-selectable')!;
		const mousedown = (detail: number) => {
			const event = new MouseEvent('mousedown', {
				bubbles: true,
				cancelable: true,
				detail,
				clientX: inside,
				clientY: y
			});
			target.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(mousedown(1), 'a single press is the browser’s').toBe(false);
		expect(mousedown(2), 'the second press of a double click').toBe(true);
		const selection = window.getSelection()!;
		expect(selection.isCollapsed).toBe(true);
		expect(target.contains(selection.anchorNode)).toBe(true);
	});
	it('lands in the deepest gap again once the pointer has moved 4px away', async () => {
		const { container, inside, above } = await scene();
		press(inside, above);
		// The pointer shakes a little between the two presses of a double press
		move_to(inside + 2, above + 2);
		expect(gap_under(inside, above), 'after 3px').toEqual(gap(BODY, 2));
		move_to(inside + 4, above);
		expect(gap_under(inside, above), 'after 4px').toEqual(gap(SECTION, 0));
		expect(container.querySelector('[data-sent-to-back]')).toBeNull();

		// A press somewhere else starts at the deepest gap too, also without
		// a move before it (a touch sends none)
		press(inside, above);
		expect(gap_under(inside, above)).toEqual(gap(BODY, 2));
		press(inside + 40, above);
		expect(gap_under(inside, above), 'after a press elsewhere').toEqual(gap(SECTION, 0));
	});

	it('leaves a press where no gap lies to the browser', async () => {
		const { session, container, above } = await scene();
		session.selection = {
			type: 'text',
			path: [...SECTION, 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		// The body's padding left of the blocks: no gap reaches it
		const x = element_at(container, BODY, 'node_array')!.getBoundingClientRect().left + 2;
		expect(gap_under(x, above).array).toBeUndefined();
		const target = document.elementFromPoint(x, above)!;
		const init = { bubbles: true, cancelable: true, clientX: x, clientY: above, button: 0 };
		target.dispatchEvent(new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' }));
		await settle();
		const mouse = new MouseEvent('mousedown', init);
		target.dispatchEvent(mouse);
		await settle();
		expect(mouse.defaultPrevented).toBe(false);
		expect(session.selection?.type).toBe('text');
	});
});
