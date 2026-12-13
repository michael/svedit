import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { deserialize_path } from '@svedit/core';
import SveditTestWithKeymap from './testing_components/SveditTestWithKeymap.js';
import { settle, make_story_session } from './test_utils.js';
import { path_str_of } from '@svedit/demo-shared/src/test_dom.js';

async function render_editor(session: ReturnType<typeof make_story_session>) {
	return (await render(createElement(SveditTestWithKeymap, { session }))).container;
}

/**
 * Tab and Shift+Tab move between the editor's fields, Esc climbs to the top
 * level and clears the selection there, and typing at a node caret starts a
 * new node. Keys go through the real KeyMapper (SveditTestWithKeymap).
 */

function key(target: Element, key_name: string, shift = false): KeyboardEvent {
	const event = new KeyboardEvent('keydown', {
		key: key_name,
		shiftKey: shift,
		bubbles: true,
		cancelable: true
	});
	target.dispatchEvent(event);
	return event;
}

const buttons = ['page_1', 'body', 0, 'buttons'];
const button_text = (index: number) => [...buttons, index, 'content'];
const caret = (path: (string | number)[], offset = 0) => ({
	type: 'text' as const,
	path,
	anchor_offset: offset,
	focus_offset: offset
});

async function mount(n_buttons = 2) {
	const session = make_story_session(n_buttons);
	const container = await render_editor(session);
	await settle();
	const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
	canvas.focus();
	await settle();
	return { session, canvas };
}

describe('field navigation and typing at a node caret', () => {
	it('Tab and Shift+Tab move between text fields, to the start and to the end', async () => {
		const { session, canvas } = await mount();
		session.selection = caret(button_text(0), 2);
		await settle();
		expect(key(canvas, 'Tab').defaultPrevented).toBe(true);
		expect(session.selection).toEqual(caret(button_text(1), 0));
		await settle();
		key(canvas, 'Tab', true);
		const length = session.get(button_text(0)).content.length;
		expect(session.selection).toEqual(caret(button_text(0), length));
	});

	it('Tab from a node caret goes to the node after it, Shift+Tab to the node before it', async () => {
		const { session, canvas } = await mount();
		const node_caret = { type: 'node' as const, path: buttons, anchor_offset: 1, focus_offset: 1 };
		session.selection = node_caret;
		await settle();
		key(canvas, 'Tab');
		expect(session.selection).toEqual(caret(button_text(1), 0));
		session.selection = node_caret;
		await settle();
		key(canvas, 'Tab', true);
		const length = session.get(button_text(0)).content.length;
		expect(session.selection).toEqual(caret(button_text(0), length));
	});

	it('leaves Tab to the browser at the last field', async () => {
		const { session, canvas } = await mount();
		const fields = canvas.querySelectorAll<HTMLElement>('[data-type="text"]');
		const last = fields[fields.length - 1];
		const selection = caret(deserialize_path(path_str_of(last)!), 0);
		session.selection = selection;
		await settle();
		expect(key(canvas, 'Tab').defaultPrevented).toBe(false);
		expect(session.selection).toEqual(selection);
	});

	it('Esc climbs from a text field to the top level and then clears the selection', async () => {
		const { session, canvas } = await mount();
		session.selection = caret(button_text(1), 1);
		await settle();
		key(canvas, 'Escape');
		expect(session.selection).toEqual({
			type: 'node',
			path: buttons,
			anchor_offset: 1,
			focus_offset: 2
		});
		await settle();
		key(canvas, 'Escape');
		expect(session.selection).toEqual({
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: 1
		});
		await settle();
		key(canvas, 'Escape');
		expect(session.selection).toBeNull();
		// The native selection goes with it, so nothing stays highlighted
		const dom_selection = window.getSelection();
		expect(!!dom_selection?.anchorNode && canvas.contains(dom_selection.anchorNode)).toBe(false);
		// and the editor lets go of the focus, so no caret comes back
		expect(canvas.contains(document.activeElement)).toBe(false);
		await settle();
		expect(session.selection).toBeNull();
	});

	it('typing at a node caret inserts a node of the default type with the typed text', async () => {
		const { session, canvas } = await mount();
		session.selection = { type: 'node', path: buttons, anchor_offset: 2, focus_offset: 2 };
		await settle();
		canvas.dispatchEvent(
			new InputEvent('beforeinput', {
				inputType: 'insertText',
				data: 'G',
				bubbles: true,
				cancelable: true
			})
		);
		await settle();
		expect(session.get(buttons).nodes.length).toBe(3);
		expect(session.get(button_text(2)).content).toBe('G');
		expect(session.selection).toEqual(caret(button_text(2), 1));
		// One undo step removes the node again
		session.undo();
		expect(session.get(buttons).nodes.length).toBe(2);
	});

	it('Tab reaches an empty node array and leaves it again', async () => {
		const { session, canvas } = await mount(0);
		const empty_caret = { type: 'node' as const, path: buttons, anchor_offset: 0, focus_offset: 0 };
		session.selection = empty_caret;
		await settle();
		key(canvas, 'Tab', true);
		const before = session.selection;
		expect(before?.type).toBe('text');
		await settle();
		key(canvas, 'Tab');
		expect(session.selection).toEqual(empty_caret);
	});

	it('the arrow keys step a node caret out of an array and back in, where the levels meet', async () => {
		const { session, canvas } = await mount();
		const node_caret = (path: (string | number)[], offset: number) => ({
			type: 'node' as const,
			path,
			anchor_offset: offset,
			focus_offset: offset
		});
		// After the last button, which is where the story ends
		session.selection = node_caret(buttons, 2);
		await settle();
		expect(key(canvas, 'ArrowDown').defaultPrevented).toBe(true);
		expect(session.selection).toEqual(node_caret(['page_1', 'body'], 1));
		await settle();
		expect(key(canvas, 'ArrowUp').defaultPrevented).toBe(true);
		expect(session.selection).toEqual(node_caret(buttons, 2));
		await settle();
		// Between two buttons the arrow key keeps its native movement
		session.selection = node_caret(buttons, 1);
		await settle();
		expect(key(canvas, 'ArrowRight').defaultPrevented).toBe(false);
	});
});
