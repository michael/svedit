/**
 * Where arrays nest, an edge gap of the nested array and a gap of the
 * array around it lie on the same seam, and both show. A press takes the
 * deepest gap under it, a gap starts at its array's own edge, and pressing
 * again on the same spot steps one level out ("Where arrays nest" in
 * docs/insertion-geometry.md).
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { nesting_section_doc } from '@svedit/demo-shared/src/nesting_fixture.js';
import { element_at, gap_array_of, gap_offset_of } from '@svedit/demo-shared/src/test_dom.js';
import { serialize_path } from '@svedit/core';
import type { DocumentPath } from '../lib/types.js';
import { NestingStage } from './testing_components/NestingFixture.js';
import { find_nodes, make_nesting_session, settle } from './test_utils.js';

const BODY: DocumentPath = ['page_1', 'body'];
const SECTION: DocumentPath = [...BODY, 2, 'children'];

/** The gap under a point: its array and its offset. */
function gap_under(x: number, y: number) {
	const el = document.elementFromPoint(x, y);
	return { el: el!, array: gap_array_of(el), offset: gap_offset_of(el) };
}

/** A mouse press on what is under the point. */
function press(x: number, y: number) {
	const { el } = gap_under(x, y);
	el.dispatchEvent(
		new PointerEvent('pointerdown', {
			pointerType: 'mouse',
			bubbles: true,
			cancelable: true,
			clientX: x,
			clientY: y,
			button: 0
		})
	);
}

function move_pointer(x: number, y: number) {
	document.dispatchEvent(
		new PointerEvent('pointermove', { pointerType: 'mouse', bubbles: true, clientX: x, clientY: y })
	);
}

/**
 * The texts p_1 and p_2, then the section sec_1, indented by 40px, then
 * p_3. Returns a height on the seam above the section's first text, a
 * point right of the section's start and one left of it.
 */
async function seam_scene() {
	const session = make_nesting_session(nesting_section_doc(true));
	const { container } = await render(createElement(NestingStage, { session }));
	await settle();
	// The indentation a layout gives a nested container
	element_at(container, [...BODY, 2], 'node')!.style.paddingLeft = '40px';
	await settle();
	const section = element_at(container, SECTION, 'node_array')!;
	const body = element_at(container, BODY, 'node_array')!;
	const first = find_nodes(section)[0].getBoundingClientRect();
	const y = first.top - 3;
	const inside = first.left + 20;
	const outside = find_nodes(body)[0].getBoundingClientRect().left + 10;
	expect(outside, 'left of the section').toBeLessThan(section.getBoundingClientRect().left);
	return { session, container, y, inside, outside };
}

const SECTION_GAP = { array: serialize_path(SECTION), offset: 0 };
const BODY_GAP = { array: serialize_path(BODY), offset: 2 };

describe('a press on a seam two arrays share', () => {
	it('lands in the nested array right of its start, and in the outer one left of it', async () => {
		const { y, inside, outside } = await seam_scene();
		expect(gap_under(inside, y)).toMatchObject(SECTION_GAP);
		expect(gap_under(outside, y)).toMatchObject(BODY_GAP);
	});

	it('lands one level out when pressed again on the same spot', async () => {
		const { y, inside } = await seam_scene();
		expect(gap_under(inside, y)).toMatchObject(SECTION_GAP);
		press(inside, y);
		expect(gap_under(inside, y), 'the second press').toMatchObject(BODY_GAP);
	});

	it('keeps a caret in the gap on a double click, where the browser would select a range', async () => {
		const { y, inside } = await seam_scene();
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
		const { y, inside } = await seam_scene();
		press(inside, y);
		// A pointer that stays within 4px of the press is still on the spot
		move_pointer(inside + 2, y + 2);
		expect(gap_under(inside, y), 'after a move of under 4px').toMatchObject(BODY_GAP);
		move_pointer(inside + 4, y);
		expect(gap_under(inside, y), 'after a move of 4px').toMatchObject(SECTION_GAP);
		expect(gap_under(inside + 4, y), 'where the pointer is now').toMatchObject(SECTION_GAP);
	});
});

describe('a press where no gap lies', () => {
	it('is left to the browser', async () => {
		const session = make_nesting_session(nesting_section_doc());
		const { container } = await render(createElement(NestingStage, { session }));
		await settle();
		session.selection = {
			type: 'text',
			path: [...SECTION, 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		const body = element_at(container, BODY, 'node_array')!;
		// The body's padding far to the left of the blocks: no gap reaches it.
		const box = body.getBoundingClientRect();
		const first = find_nodes(body)[0].getBoundingClientRect();
		const x = box.left + 2;
		const y = first.top + first.height / 2;
		const target = document.elementFromPoint(x, y)!;
		expect(gap_array_of(target)).toBeUndefined();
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
