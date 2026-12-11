import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTestWithInnerInput from './testing_components/SveditTestWithInnerInput.js';
import { KeyMapper } from '@svedit/core';
import { settle, make_story_session } from './test_utils.js';

async function mount_editor(editable: boolean) {
	const session = make_story_session(2);
	const { container } = await render(
		createElement(SveditTestWithInnerInput, { session, editable, key_mapper: new KeyMapper() })
	);
	await settle();
	const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
	const input = container.querySelector('[data-testid="inner-input"]') as HTMLInputElement;
	return { session, canvas, input };
}

/**
 * A primary press on a region marked data-select="node" selects the region's
 * node as a whole, before the canvas takes focus. Everything else inside the
 * region keeps its native behaviour: other buttons and modified clicks, text,
 * custom properties, node gaps, nested nodes and form fields.
 */

const BODY = ['page_1', 'body'];
const STORY = '[data-path="page_1__body__0"][data-type="node"]';
const STORY_SELECTION = { type: 'node', path: BODY, anchor_offset: 0, focus_offset: 1 };

async function mount(editable = true) {
	const { session, canvas, input } = await mount_editor(editable);
	const story = canvas.querySelector(STORY) as HTMLElement;
	story.setAttribute('data-select', 'node');
	// Start with focus outside the canvas, in a form field next to it
	input.focus();
	await settle();
	return { session, canvas, input, story };
}

function press(target: Element, init: MouseEventInit = {}) {
	const options = { bubbles: true, cancelable: true, composed: true, button: 0, ...init };
	const pointer = new PointerEvent('pointerdown', { ...options, pointerType: 'mouse' });
	target.dispatchEvent(pointer);
	const mouse = new MouseEvent('mousedown', options);
	target.dispatchEvent(mouse);
	return { pointer, mouse };
}

describe('data-select="node"', () => {
	it('selects the node of a pressed region before the canvas takes focus', async () => {
		const { session, canvas, story } = await mount();
		let at_focus: { selection: unknown; inputmode: string | null } | null = null;
		canvas.addEventListener('focus', () => {
			at_focus = {
				selection: structuredClone(session.selection),
				inputmode: canvas.getAttribute('inputmode')
			};
		});
		const { mouse } = press(story);
		await settle();
		expect(session.selection).toEqual(STORY_SELECTION);
		expect(at_focus).toEqual({ selection: STORY_SELECTION, inputmode: 'none' });
		expect(document.activeElement).toBe(canvas);
		// The native caret placement and focus change of the press are cancelled
		expect(mouse.defaultPrevented).toBe(true);
	});

	it('ignores other buttons and presses with a modifier key', async () => {
		const { session, story } = await mount();
		const before = session.selection;
		const presses: MouseEventInit[] = [
			{ button: 1 },
			{ button: 2 },
			{ shiftKey: true },
			{ ctrlKey: true },
			{ altKey: true },
			{ metaKey: true }
		];
		for (const init of presses) {
			const { mouse } = press(story, init);
			await settle();
			expect(session.selection, JSON.stringify(init)).toEqual(before);
			expect(mouse.defaultPrevented, JSON.stringify(init)).toBe(false);
		}
	});

	it('leaves text, custom properties, gaps and nested nodes inside the region alone', async () => {
		const { session, story } = await mount();
		const before = session.selection;
		const targets = {
			text: story.querySelector('[data-path="page_1__body__0__title"][data-type="text"]'),
			property: story.querySelector('[data-path="page_1__body__0__image"][data-type="property"]'),
			gap: story.querySelector(
				'[data-gap-array-path="page_1__body__0__buttons"] .svedit-selectable'
			),
			nested_node: story.querySelector(
				'[data-path="page_1__body__0__buttons__0"][data-type="node"]'
			)
		};
		for (const [name, target] of Object.entries(targets)) {
			expect(target, name).toBeTruthy();
			const { mouse } = press(target!);
			await settle();
			expect(session.selection, name).toEqual(before);
			expect(mouse.defaultPrevented, name).toBe(false);
		}
	});

	it('leaves a form field inside the region alone', async () => {
		const { session, story } = await mount();
		const island = document.createElement('div');
		island.contentEditable = 'false';
		const field = document.createElement('input');
		island.appendChild(field);
		story.appendChild(island);
		const before = session.selection;
		const { mouse } = press(field);
		await settle();
		expect(session.selection).toEqual(before);
		expect(mouse.defaultPrevented).toBe(false);
		island.remove();
	});

	it('does nothing in read mode', async () => {
		const { session, story } = await mount(false);
		const before = session.selection;
		expect(press(story).mouse.defaultPrevented).toBe(false);
		await settle();
		expect(session.selection).toEqual(before);
	});

	it('does nothing outside a marked region', async () => {
		const { session, story } = await mount();
		story.removeAttribute('data-select');
		const before = session.selection;
		expect(press(story).mouse.defaultPrevented).toBe(false);
		await settle();
		expect(session.selection).toEqual(before);
	});
});
