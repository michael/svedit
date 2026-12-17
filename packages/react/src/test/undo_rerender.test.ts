/**
 * Typing records splice ops. Undo and redo replay them and must notify the
 * edited node, or useSvedit skips the reader of the text (it wakes only
 * components whose selector read a changed key) and the DOM keeps the
 * stale text.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { SveditContextObject } from '../lib/context.js';
import { useNode } from '../lib/hooks.js';
import create_test_session from './create_test_session.js';
import { tick } from './test_utils.js';

const TITLE = ['story_1', 'title'];

describe('undo and redo of typing', () => {
	it('re-render the reader of the edited text', async () => {
		const session = create_test_session();
		let renders = 0;
		function Reader() {
			const title = useNode<{ content: string }>(TITLE);
			renders += 1;
			return createElement('span', { 'data-testid': 'value' }, title.content);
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
		const before = value()!;

		session.selection = { type: 'text', path: TITLE, anchor_offset: 0, focus_offset: 0 };
		session.apply(session.tr.insert_text('x'), { batch: true });
		session.apply(session.tr.insert_text('y'), { batch: true });
		await tick();
		expect(session.history.at(-1)!.ops[0][0]).toBe('splice');
		expect(value()).toBe('xy' + before);
		const typed_renders = renders;

		session.undo();
		await tick();
		expect(value()).toBe(before);
		expect(renders).toBeGreaterThan(typed_renders);

		session.redo();
		await tick();
		expect(value()).toBe('xy' + before);
	});
});
