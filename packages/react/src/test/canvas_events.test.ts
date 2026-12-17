import { describe, it, expect, vi, afterEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { userEvent } from 'vitest/browser';
import SveditTestWithInnerInput from './testing_components/SveditTestWithInnerInput.js';
import { KeyMapper } from '@svedit/core';
import { settle, make_story_session } from './test_utils.js';
import type { SveditContext } from '../lib/types.js';
import { element_at } from '@svedit/demo-shared/src/test_dom.js';

/**
 * The canvas handles input, composition and clipboard events for the
 * document only. It leaves alone what is not its to handle: copy and cut at
 * a caret, every event of a form field inside the canvas, input in read
 * mode, and the caret a click places when focus returns from inside.
 */

const BUTTONS = ['page_1', 'body', 0, 'buttons'];
const TITLE = ['page_1', 'body', 0, 'title'];

async function mount(editable = true) {
	const session = make_story_session(2);
	const key_mapper = new KeyMapper();
	const { container } = await render(
		createElement(SveditTestWithInnerInput, { session, editable, key_mapper })
	);
	await settle();
	const canvas = container.querySelector('.svedit-canvas') as HTMLElement;
	const input = container.querySelector('[data-testid="inner-input"]') as HTMLInputElement;
	return { session, key_mapper, container, canvas, input };
}

function get_context() {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

function text_caret(offset: number) {
	return { type: 'text', path: TITLE, anchor_offset: offset, focus_offset: offset } as const;
}

function make_clipboard() {
	const written: string[] = [];
	const data = {
		setData: (format: string) => written.push(format),
		getData: (format: string) => (format === 'text/plain' ? 'pasted' : ''),
		types: ['text/plain'],
		items: [],
		files: []
	};
	return { written, data };
}

function dispatch_clipboard(target: EventTarget, type: string, data: object) {
	const event = new ClipboardEvent(type, { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', { value: data });
	target.dispatchEvent(event);
	return event;
}

function dispatch_beforeinput(target: EventTarget, input_type: string) {
	const event = new InputEvent('beforeinput', {
		bubbles: true,
		cancelable: true,
		inputType: input_type,
		data: input_type === 'insertText' ? 'x' : null
	});
	target.dispatchEvent(event);
	return event;
}

function first_text_node(el: Element) {
	return document.createTreeWalker(el, NodeFilter.SHOW_TEXT).nextNode() as Text;
}

describe('canvas events', () => {
	afterEach(() => {
		vi.restoreAllMocks();
	});

	it('leaves the clipboard and the document alone on copy or cut at a caret', async () => {
		const { session, canvas } = await mount();
		canvas.focus();
		await settle();
		const doc_before = session.doc;
		const { written, data } = make_clipboard();
		const carets = [
			{ type: 'node', path: BUTTONS, anchor_offset: 1, focus_offset: 1 },
			{ type: 'node', path: BUTTONS, anchor_offset: 0, focus_offset: 0 },
			text_caret(3),
			null
		];
		for (const caret of carets) {
			session.selection = caret as typeof session.selection;
			await settle();
			for (const type of ['copy', 'cut']) {
				const event = dispatch_clipboard(canvas, type, data);
				expect(event.defaultPrevented, `${type} at ${JSON.stringify(caret)}`).toBe(false);
			}
		}
		expect(written).toEqual([]);
		expect(session.doc).toBe(doc_before);
	});

	it('still copies a property selection', async () => {
		const { session, canvas } = await mount();
		canvas.focus();
		await settle();
		session.selection = { type: 'property', path: ['page_1', 'body', 0, 'image'] };
		await settle();
		const { written, data } = make_clipboard();
		const event = dispatch_clipboard(canvas, 'copy', data);
		expect(event.defaultPrevented).toBe(true);
		expect(written).toContain('text/html');
	});

	it('lets an input inside the canvas type and delete by itself', async () => {
		const { session, canvas, input } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(3);
		await settle();
		const doc_before = session.doc;
		input.focus();
		await settle();
		await userEvent.keyboard('ab');
		await userEvent.keyboard('{Backspace}');
		expect(input.value).toBe('a');
		expect(session.doc).toBe(doc_before);

		// Nor does Backspace in the field delete selected nodes
		session.selection = { type: 'node', path: BUTTONS, anchor_offset: 0, focus_offset: 2 };
		input.focus();
		await settle();
		await userEvent.keyboard('{Backspace}');
		expect(input.value).toBe('');
		expect(session.doc).toBe(doc_before);
	});

	it('leaves every beforeinput of an input inside the canvas to the input', async () => {
		const { session, canvas, input } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(3);
		await settle();
		const doc_before = session.doc;
		input.focus();
		await settle();
		for (const input_type of [
			'insertText',
			'deleteContentBackward',
			'historyUndo',
			'insertFromPaste'
		]) {
			const event = dispatch_beforeinput(input, input_type);
			expect(event.defaultPrevented, input_type).toBe(false);
		}
		expect(session.doc).toBe(doc_before);
	});

	it('lets an input inside the canvas compose by itself', async () => {
		const { session, canvas, input, key_mapper } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(3);
		await settle();
		const doc_before = session.doc;
		input.focus();
		await settle();
		const exec_spy = vi.spyOn(document, 'execCommand');
		input.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		expect(key_mapper.skip_onkeydown).toBe(false);
		expect(get_context().is_composing).toBe(false);
		input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'é' }));
		await settle({ ms: 150 });
		expect(exec_spy).not.toHaveBeenCalled();
		expect(key_mapper.skip_onkeydown).toBe(false);
		expect(session.doc).toBe(doc_before);
	});

	it('lets an input inside the canvas copy, cut and paste by itself', async () => {
		const { session, canvas, input } = await mount();
		canvas.focus();
		await settle();
		session.selection = { type: 'node', path: BUTTONS, anchor_offset: 0, focus_offset: 2 };
		await settle();
		const doc_before = session.doc;
		input.focus();
		await settle();
		const { written, data } = make_clipboard();
		for (const type of ['copy', 'cut', 'paste']) {
			const event = dispatch_clipboard(input, type, data);
			expect(event.defaultPrevented, type).toBe(false);
		}
		await settle();
		expect(written).toEqual([]);
		expect(session.doc).toBe(doc_before);
	});

	it('ignores beforeinput and composition in read mode', async () => {
		const { session, canvas, input, key_mapper } = await mount(false);
		session.selection = text_caret(3);
		await settle();
		const doc_before = session.doc;
		const exec_spy = vi.spyOn(document, 'execCommand').mockImplementation(() => true);
		// A foreign editor an app renders inside the read-only canvas
		const widget = document.createElement('div');
		widget.contentEditable = 'true';
		widget.textContent = 'Widget';
		canvas.appendChild(widget);
		widget.focus();
		await settle();
		for (const target of [canvas, widget]) {
			const event = dispatch_beforeinput(target, 'insertText');
			expect(event.defaultPrevented).toBe(false);
			target.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
			expect(key_mapper.skip_onkeydown).toBe(false);
			expect(get_context().is_composing).toBe(false);
			target.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'é' }));
		}
		input.focus();
		await settle();
		await userEvent.keyboard('ab');
		expect(input.value).toBe('ab');
		await settle({ ms: 150 });
		expect(exec_spy).not.toHaveBeenCalled();
		expect(session.doc).toBe(doc_before);
	});

	it('finishes a composition that started before read mode', async () => {
		const { session, canvas, key_mapper } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(3);
		await settle();
		const exec_spy = vi.spyOn(document, 'execCommand').mockImplementation(() => true);
		canvas.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
		expect(key_mapper.skip_onkeydown).toBe(true);
		const context = get_context();
		context.editable = false;
		await settle();
		const doc_before = session.doc;
		canvas.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: 'é' }));
		await settle({ ms: 150 });
		expect(key_mapper.skip_onkeydown).toBe(false);
		expect(context.is_composing).toBe(false);
		// Read mode applies nothing
		expect(exec_spy).not.toHaveBeenCalled();
		expect(session.doc).toBe(doc_before);
	});

	it('keeps the clicked caret when a click returns focus from inside the canvas', async () => {
		const { session, container, canvas, input } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(0);
		await settle();
		input.focus();
		await settle();
		expect(document.activeElement).toBe(input);

		// A click into the title: pointer down, then the browser places the
		// caret and focuses the canvas
		const title_el = element_at(container, TITLE, 'text') as HTMLElement;
		const text_node = first_text_node(title_el);
		title_el.dispatchEvent(
			new PointerEvent('pointerdown', { bubbles: true, button: 0, pointerType: 'mouse' })
		);
		window.getSelection()!.collapse(text_node, 3);
		if (document.activeElement !== canvas) canvas.focus();
		await settle();

		expect(document.activeElement).toBe(canvas);
		const dom_selection = window.getSelection()!;
		expect(dom_selection.anchorNode).toBe(text_node);
		expect(dom_selection.anchorOffset).toBe(3);
		expect(session.selection).toEqual(text_caret(3));
	});

	it('renders the model selection when the keyboard returns focus from inside the canvas', async () => {
		const { session, container, canvas, input } = await mount();
		canvas.focus();
		await settle();
		session.selection = text_caret(0);
		await settle();
		input.focus();
		await settle();

		// No pointer down: focus comes back by keyboard (Shift+Tab) or script
		const title_el = element_at(container, TITLE, 'text') as HTMLElement;
		const text_node = first_text_node(title_el);
		window.getSelection()!.collapse(text_node, 3);
		if (document.activeElement !== canvas) canvas.focus();
		await settle();

		expect(document.activeElement).toBe(canvas);
		expect(window.getSelection()!.anchorOffset).toBe(0);
		expect(session.selection).toEqual(text_caret(0));
	});
});
