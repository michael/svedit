import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { userEvent } from 'vitest/browser';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_story_session } from './test_utils.js';

const path = ['page_1', 'body', 0, 'title'];

/** Mounts a story titled 'ab link cd' with a mark on 'link' (3 to 7). */
async function mount(offset: number, title = 'ab link cd') {
	const session = make_story_session(1);
	const tr = session.tr;
	tr.create({ id: 'mark_1', type: 'emphasis' });
	tr.set(path, {
		content: title,
		marks: [{ start_offset: 3, end_offset: 7, node_id: 'mark_1' }],
		annotations: []
	});
	session.apply(tr);
	const { container } = await render(createElement(SveditTest, { session }));
	await settle();
	container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
	session.selection = { type: 'text', path, anchor_offset: offset, focus_offset: offset };
	await settle();
	const press = async (keys: string) => {
		await userEvent.keyboard(keys);
		await settle();
	};
	const caret = () => {
		const selection = session.selection;
		if (selection?.type !== 'text') throw new Error('Expected a text selection');
		return [selection.anchor_offset, selection.affinity ?? 'outside'];
	};
	const marked = () => {
		const { content, marks } = session.get(path);
		return content.slice(marks[0].start_offset, marks[0].end_offset);
	};
	const indicator = container.querySelector<HTMLElement>('.caret-affinity')!;
	/** Where the foot is drawn relative to the native caret, or null while hidden. */
	const foot = () => {
		if (indicator.hidden) return null;
		const foot_rect = indicator.getBoundingClientRect();
		const caret_rect = window.getSelection()!.getRangeAt(0).getClientRects()[0];
		expect(Math.abs(foot_rect.bottom - caret_rect.bottom)).toBeLessThan(1.5);
		const center = (foot_rect.left + foot_rect.right) / 2;
		expect(Math.abs(center - caret_rect.left)).toBeLessThan(5);
		return center < caret_rect.left ? 'left' : 'right';
	};
	return { container, session, press, caret, marked, foot };
}

describe('caret affinity', () => {
	it('stops on both sides of each mark boundary', async () => {
		const { press, caret, foot } = await mount(2);
		expect(foot()).toBe(null);
		const stops = [
			[[3, 'outside'], 'left'],
			[[3, 'forward'], 'right'],
			[[4, 'outside'], null],
			[[5, 'outside'], null],
			[[6, 'outside'], null],
			[[7, 'backward'], 'left'],
			[[7, 'outside'], 'right'],
			[[8, 'outside'], null]
		];
		for (const [position, side] of stops) {
			await press('{ArrowRight}');
			expect(caret()).toEqual(position);
			expect(foot()).toBe(side);
		}
		for (const [position, side] of stops.slice(0, -1).reverse()) {
			await press('{ArrowLeft}');
			expect(caret()).toEqual(position);
			expect(foot()).toBe(side);
		}
	});

	it('extends the mark when typing inside, and not when typing outside', async () => {
		const { press, caret, marked } = await mount(6);
		await press('{ArrowRight}');
		await press('xy');
		expect(marked()).toBe('linkxy');
		expect(caret()).toEqual([9, 'backward']);
		await press('{Backspace}');
		expect(marked()).toBe('linkx');
		expect(caret()).toEqual([8, 'backward']);
		await press('{ArrowRight}');
		await press('z');
		expect(marked()).toBe('linkx');
		expect(caret()).toEqual([9, 'outside']);
	});

	it('extends the mark at its start', async () => {
		const { press, marked } = await mount(3);
		await press('a');
		expect(marked()).toBe('link');
		await press('{ArrowRight}');
		await press('b');
		expect(marked()).toBe('blink');
	});

	it('can leave a mark at the end of the text', async () => {
		const { press, caret, marked, foot } = await mount(6, 'ab link');
		await press('{ArrowRight}');
		expect(caret()).toEqual([7, 'backward']);
		expect(foot()).toBe('left');
		await press('{ArrowRight}');
		expect(caret()).toEqual([7, 'outside']);
		expect(foot()).toBe('right');
		await press('x');
		expect(marked()).toBe('link');
	});

	it('keeps the foot at the caret when the text rewraps', async () => {
		const { container, foot } = await mount(7);
		const caret_top = () => window.getSelection()!.getRangeAt(0).getClientRects()[0].top;
		const text_top = () =>
			container.querySelector('[data-path="page_1__body__0__title"]')!.getBoundingClientRect().top;
		const offset_before = caret_top() - text_top();
		expect(foot()).toBe('right');
		container.style.width = '60px';
		await settle();
		// The mark wrapped to another line
		expect(caret_top() - text_top()).toBeGreaterThan(offset_before + 5);
		expect(foot()).toBe('right');
	});

	it('handles a key pressed before selectionchange reports the last caret move', async () => {
		const { container, press, caret } = await mount(6);
		const canvas_el = container.querySelector<HTMLElement>('.svedit-canvas')!;
		/** Moves the native caret and presses a key in the same task. */
		const move_and_press = (direction: 'forward' | 'backward', key: string) => {
			window.getSelection()!.modify('move', direction, 'character');
			const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
			canvas_el.dispatchEvent(event);
			return event.defaultPrevented;
		};
		// Reaches the end of the mark, so the key has to step out of it
		expect(move_and_press('forward', 'ArrowRight')).toBe(true);
		await settle();
		expect(caret()).toEqual([7, 'outside']);
		// Leaves the boundary, so the key belongs to the browser
		expect(move_and_press('forward', 'ArrowLeft')).toBe(false);
		await settle();
		expect(caret()).toEqual([8, 'outside']);
		await press('{ArrowLeft}');
		expect(caret()).toEqual([7, 'outside']);
	});
});
