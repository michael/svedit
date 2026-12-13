/**
 * Which gaps show in arrays nested in each other (NodeGap, "Which gaps
 * show"; core's nesting.ts). The test document: a column of two stories,
 * each with a row of buttons, and a list, a column of list items.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-vue';
import SveditTest from './testing_components/SveditTest.vue';
import create_test_session from './create_test_session.js';
import { settle } from './test_utils.js';
import { element_at, gap_at, marker_at } from '@svedit/demo-shared/src/test_dom.js';
import type { DocumentPath, Selection } from '../lib/types.js';

const BODY: DocumentPath = ['page_1', 'body'];
const BUTTONS: DocumentPath = [...BODY, 0, 'buttons'];
const LIST: DocumentPath = [...BODY, 2, 'list_items'];

const caret_in = (path: DocumentPath): Selection => ({
	type: 'text',
	path,
	anchor_offset: 0,
	focus_offset: 0
});

async function setup(selection: Selection | null = null) {
	const session = create_test_session();
	session.config = { ...session.config, visibility_culling: false };
	const { container, unmount } = await render(SveditTest, { props: { session } });
	container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
	session.selection = selection;
	await settle();
	return { session, container: container as HTMLElement, unmount };
}

/** Whether the gap at an offset has a box, and whether its marker does. */
function shown(container: HTMLElement, path: DocumentPath, offset: number) {
	const selectable = gap_at(container, path, offset)?.querySelector('.svedit-selectable');
	expect(selectable, `gap ${path.join('.')} ${offset}`).toBeTruthy();
	const marker = marker_at(container, path, offset);
	return {
		gap: getComputedStyle(selectable!).display !== 'none',
		marker: !!marker && getComputedStyle(marker).display !== 'none'
	};
}
const SHOWN = { gap: true, marker: true };
const HIDDEN = { gap: false, marker: false };

describe('gaps of nested arrays', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('shows the top-level gaps and every gap between two nodes while nothing is selected', async () => {
		const { container } = await setup();
		for (let offset = 0; offset <= 3; offset++) {
			expect(shown(container, BODY, offset), `body ${offset}`).toEqual(SHOWN);
		}
		expect(shown(container, LIST, 1), 'between two list items').toEqual(SHOWN);
	});

	it('hides the edge gaps of an idle array inside an array that flows the same way', async () => {
		const { container } = await setup();
		// The list is a column in the body's column
		expect(shown(container, LIST, 0), 'before the first list item').toEqual(HIDDEN);
		expect(shown(container, LIST, 2), 'after the last list item').toEqual(HIDDEN);
		// The buttons are a row in the body's column: no gap of the body can
		// share a line with theirs
		expect(shown(container, BUTTONS, 0), 'before the first button').toEqual(SHOWN);
		expect(shown(container, BUTTONS, 1), 'after the last button').toEqual(SHOWN);
	});

	it('shows the edge gaps of the array holding the caret, and steps the outer gaps beside it back', async () => {
		const { container } = await setup(caret_in([...LIST, 0, 'content']));
		expect(shown(container, LIST, 0)).toEqual(SHOWN);
		expect(shown(container, LIST, 2)).toEqual(SHOWN);
		// The body flows the same way and is not active: its gaps beside the
		// list, which holds the caret, step back; its other gaps stay
		expect(shown(container, BODY, 2), 'before the list').toEqual(HIDDEN);
		expect(shown(container, BODY, 3), 'after the list').toEqual(HIDDEN);
		expect(shown(container, BODY, 1), 'between the stories').toEqual(SHOWN);
	});

	it('keeps the nearest enclosing array across the axis active too', async () => {
		const { container } = await setup(caret_in([...BUTTONS, 0, 'content']));
		// The buttons are a row, the body a column: both are active, so the
		// body's gaps beside the story holding the caret show
		expect(shown(container, BODY, 0), 'before the story').toEqual(SHOWN);
		expect(shown(container, BODY, 1), 'after the story').toEqual(SHOWN);
		expect(shown(container, BUTTONS, 0)).toEqual(SHOWN);
	});

	it('follows an array that turns from a row into a column', async () => {
		const { container } = await setup(caret_in([...BUTTONS, 0, 'content']));
		expect(shown(container, BODY, 0), 'beside the story, across the axis').toEqual(SHOWN);
		const buttons = element_at(container, BUTTONS, 'node_array') as HTMLElement;
		const frames = async () => {
			// The registry reads a resized array in the frame after the resize
			for (let frame = 0; frame < 4; frame++) {
				await new Promise((resolve) => requestAnimationFrame(resolve));
			}
			await settle();
		};

		// As a breakpoint would: the buttons stack and grow, so the body's
		// gaps beside the story could share a line with theirs
		buttons.style.setProperty('--row', '0');
		buttons.style.flexDirection = 'column';
		buttons.style.minHeight = '200px';
		await frames();
		expect(shown(container, BODY, 0), 'before the story').toEqual(HIDDEN);
		expect(shown(container, BODY, 1), 'after the story').toEqual(HIDDEN);

		// A turn that resizes nothing is picked up when the window resizes
		buttons.style.setProperty('--row', '1');
		buttons.style.flexDirection = 'row';
		window.dispatchEvent(new Event('resize'));
		await frames();
		expect(shown(container, BODY, 0), 'before the story').toEqual(SHOWN);
	});

	it('counts the depth of an array in --svedit-depth', async () => {
		const { container } = await setup();
		const depth = (path: DocumentPath) =>
			getComputedStyle(element_at(container, path, 'node_array')!).getPropertyValue(
				'--svedit-depth'
			);
		expect(depth(BODY)).toBe('0');
		expect(depth(LIST)).toBe('1');
		expect(depth(BUTTONS)).toBe('1');
	});

	it('lands a press on an idle array in the hidden gap under the pointer', async () => {
		// Where the list's leading gap is while the list is active
		const { session, container } = await setup(caret_in([...LIST, 0, 'content']));
		const box = gap_at(container, LIST, 0)!
			.querySelector('.svedit-selectable')!
			.getBoundingClientRect();
		const point = { clientX: box.left + box.width / 2, clientY: box.top + box.height / 2 };
		session.selection = null;
		await settle();
		expect(shown(container, LIST, 0), 'hidden again').toEqual(HIDDEN);

		// The press is on the empty space around the list, inside its node
		const list = element_at(container, LIST, 'node_array')!.parentElement!;
		const press = async (init: PointerEventInit) => {
			const down = new PointerEvent('pointerdown', {
				pointerType: 'mouse',
				bubbles: true,
				cancelable: true,
				button: 0,
				...point,
				...init
			});
			list.dispatchEvent(down);
			// A script-dispatched pair runs no microtasks in between, a real press does
			await settle();
			const mouse = new MouseEvent('mousedown', {
				bubbles: true,
				cancelable: true,
				button: 0,
				...point,
				...init
			});
			list.dispatchEvent(mouse);
			return { down, mouse };
		};

		// A press with a modifier key keeps its native meaning
		expect((await press({ shiftKey: true })).mouse.defaultPrevented).toBe(false);
		expect(session.selection).toBeNull();

		const { mouse } = await press({});
		expect(mouse.defaultPrevented, 'the native caret placement is cancelled').toBe(true);
		expect(session.selection).toEqual({
			type: 'node',
			path: LIST,
			anchor_offset: 0,
			focus_offset: 0
		});
		await settle();
		expect(shown(container, LIST, 0), 'the list is active now').toEqual(SHOWN);
	});

	it('lands a press in the hidden gap of an array that was never active', async () => {
		// Where the gap lies from its array, measured in another editor
		const measured = await setup(caret_in([...LIST, 0, 'content']));
		const box = gap_at(measured.container, LIST, 0)!
			.querySelector('.svedit-selectable')!
			.getBoundingClientRect();
		const from = element_at(measured.container, LIST, 'node_array')!.getBoundingClientRect();
		const dx = box.left + box.width / 2 - from.left;
		const dy = box.top + box.height / 2 - from.top;
		measured.unmount();

		const { session, container } = await setup();
		const list = element_at(container, LIST, 'node_array')!;
		list.scrollIntoView({ block: 'center' });
		await settle();
		const init = {
			bubbles: true,
			cancelable: true,
			button: 0,
			clientX: list.getBoundingClientRect().left + dx,
			clientY: list.getBoundingClientRect().top + dy
		};
		list.parentElement!.dispatchEvent(
			new PointerEvent('pointerdown', { ...init, pointerType: 'mouse' })
		);
		await settle();
		const mouse = new MouseEvent('mousedown', init);
		list.parentElement!.dispatchEvent(mouse);
		expect(mouse.defaultPrevented).toBe(true);
		expect(session.selection).toEqual({
			type: 'node',
			path: LIST,
			anchor_offset: 0,
			focus_offset: 0
		});
	});
});
