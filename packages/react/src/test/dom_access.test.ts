import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_story_session } from './test_utils.js';
import type { SveditContext } from '../lib/types.js';

async function mount() {
	const session = make_story_session(2);
	const { container } = await render(createElement(SveditTest, { session }));
	await settle();
	return { session, container: container as HTMLElement };
}

/**
 * `context.path_of(element)` and `context.element_at(path)`, the public
 * lookups between the DOM and the document. No element carries its path, so
 * commands and overlays go through these.
 */

const BODY = ['page_1', 'body'];
const BUTTONS = [...BODY, 0, 'buttons'];

function get_context() {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

describe('DOM access through the editor context', () => {
	it('maps elements to paths and paths to elements', async () => {
		const { container } = await mount();
		const context = get_context();
		const story = container.querySelector<HTMLElement>('[data-node-id="story_1"]')!;
		const second = container.querySelector<HTMLElement>('[data-node-id="btn_1"]')!;
		const label = second.querySelector<HTMLElement>('[data-type="text"]')!;
		const array = second.closest<HTMLElement>('[data-type="node_array"]')!;

		expect(context.path_of(story)).toEqual([...BODY, 0]);
		expect(context.path_of(second)).toEqual([...BUTTONS, 1]);
		expect(context.path_of(label)).toEqual([...BUTTONS, 1, 'content']);
		expect(context.path_of(label.firstChild as Element | null)).toEqual([...BUTTONS, 1, 'content']);
		expect(context.path_of(array)).toEqual(BUTTONS);
		expect(context.path_of(document.body)).toBeNull();

		expect(context.element_at([...BODY, 0])).toBe(story);
		expect(context.element_at([...BUTTONS, 1])).toBe(second);
		expect(context.element_at([...BUTTONS, 1, 'content'])).toBe(label);
		expect(context.element_at(BUTTONS)).toBe(array);
		expect(context.element_at([...BUTTONS, 7])).toBeNull();
	});

	it('follows an insert before the element', async () => {
		const { session, container } = await mount();
		const context = get_context();
		const second = container.querySelector<HTMLElement>('[data-node-id="btn_1"]')!;
		const tr = session.tr;
		tr.create({
			id: 'btn_new',
			type: 'button',
			content: { content: 'New', marks: [], annotations: [] },
			href: '#'
		});
		tr.set(BUTTONS, { nodes: ['btn_new', 'btn_0', 'btn_1'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(second.isConnected).toBe(true);
		expect(context.path_of(second)).toEqual([...BUTTONS, 2]);
		expect(context.element_at([...BUTTONS, 2])).toBe(second);
		expect(context.element_at([...BUTTONS, 0])!.id).toBe('btn_new');
	});
});
