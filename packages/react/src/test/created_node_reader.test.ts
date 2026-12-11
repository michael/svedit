/**
 * The first reader of a node that a transaction created subscribes to it.
 * Svelte has a trap here (a signal created while a reaction runs is not a
 * dependency of that reaction); this pins the same scenario for React's
 * tracker, where useSvedit skips session changes that touch none of the
 * keys its selector read.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { SveditContextObject } from '../lib/context.js';
import { useSvedit } from '../lib/hooks.js';
import create_test_session from './create_test_session.js';
import { tick } from './test_utils.js';

const t = (content: string) => ({ content, marks: [], annotations: [] });
const PATH = ['page_1', 'body', 3, 'content'];

describe('a node created by a transaction', () => {
	it('re-renders its first reader when it changes, and on undo and redo', async () => {
		const session = create_test_session();
		const tr = session.tr;
		tr.create({ id: 'fresh_1', type: 'paragraph', content: t('one') });
		tr.set(['page_1', 'body'], {
			nodes: ['story_1', 'story_1', 'list_1', 'fresh_1'],
			marks: [],
			annotations: []
		});
		session.apply(tr);

		let renders = 0;
		function Reader() {
			const content = useSvedit((context) => context.session.get(PATH).content as string);
			renders += 1;
			return createElement('span', { 'data-testid': 'value' }, content);
		}
		// Only what useSvedit reads: the session and a subscribable context
		const context = { session, subscribe: () => () => {} };
		const { container } = await render(
			createElement(
				SveditContextObject.Provider,
				{ value: context as never },
				createElement(Reader)
			)
		);
		const value = () => container.querySelector('[data-testid="value"]')?.textContent;
		await tick();
		expect(value()).toBe('one');
		const initial_renders = renders;

		session.selection = { type: 'text', path: PATH, anchor_offset: 3, focus_offset: 3 };
		session.apply(session.tr.insert_text('x'));
		await tick();
		expect(value()).toBe('onex');
		expect(renders).toBe(initial_renders + 1);

		session.undo();
		await tick();
		expect(value()).toBe('one');

		session.redo();
		await tick();
		expect(value()).toBe('onex');
	});
});
