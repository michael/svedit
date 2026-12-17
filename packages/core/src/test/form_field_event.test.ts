import { describe, it, expect, afterEach } from 'vitest';
import { is_form_field_event } from '../lib/index.js';

/** Dispatch an event on `target` and report what the predicate saw at `listener_el`. */
function check_at(listener_el: Element, target: Element): boolean {
	let result: boolean | undefined;
	const listener = (event: Event) => (result = is_form_field_event(event));
	listener_el.addEventListener('beforeinput', listener);
	target.dispatchEvent(
		new InputEvent('beforeinput', { bubbles: true, composed: true, inputType: 'insertText' })
	);
	listener_el.removeEventListener('beforeinput', listener);
	if (result === undefined) throw new Error('listener did not run');
	return result;
}

describe('is_form_field_event', () => {
	let host: HTMLElement;

	afterEach(() => host?.remove());

	function make_host() {
		host = document.createElement('div');
		host.contentEditable = 'true';
		document.body.appendChild(host);
		return host;
	}

	it('is true for events from inputs, textareas and selects, and from inside them', () => {
		const canvas = make_host();
		for (const tag of ['input', 'textarea', 'select']) {
			const field = document.createElement(tag);
			canvas.appendChild(field);
			expect(check_at(canvas, field), tag).toBe(true);
		}
		const select = canvas.querySelector('select')!;
		const option = document.createElement('option');
		select.appendChild(option);
		expect(check_at(canvas, option)).toBe(true);
	});

	it('is false for events from the editable content itself', () => {
		const canvas = make_host();
		const paragraph = document.createElement('p');
		paragraph.textContent = 'Text';
		canvas.appendChild(paragraph);
		expect(check_at(canvas, canvas)).toBe(false);
		expect(check_at(canvas, paragraph)).toBe(false);
	});

	it('sees a field inside an open shadow root', () => {
		const canvas = make_host();
		const component = document.createElement('div');
		canvas.appendChild(component);
		const shadow = component.attachShadow({ mode: 'open' });
		const field = document.createElement('input');
		shadow.appendChild(field);
		// At the canvas the target is retargeted to the shadow host
		expect(check_at(canvas, field)).toBe(true);
	});

	it('falls back to the target once the event is no longer dispatching', () => {
		const field = document.createElement('input');
		const event = new Event('beforeinput');
		Object.defineProperty(event, 'target', { value: field });
		expect(is_form_field_event(event)).toBe(true);
		expect(is_form_field_event(new Event('beforeinput'))).toBe(false);
	});
});
