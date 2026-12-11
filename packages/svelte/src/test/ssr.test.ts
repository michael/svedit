/**
 * The editor renders on the server. Only `pnpm build` (the demo's prerendered
 * `/`) exercised server rendering before, and a throw that happens only
 * there is invisible to the browser suites: an earlier branch had the demo's
 * `/` answer 500 while every browser test passed. Runs in the `ssr` project
 * (vitest.config.js), a node environment without a DOM.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'svelte/server';
import SveditTest from './testing_components/SveditTest.svelte';
import create_test_session from './create_test_session.js';

/** The opening tags of every element whose `data-type` is `type`, in document order. */
function tags_of_type(body: string, type: string) {
	return Array.from(body.matchAll(/<[a-z0-9-]+\s[^>]*>/g), (m) => m[0]).filter((tag) =>
		tag.includes(`data-type="${type}"`)
	);
}

function attr(tag: string, name: string) {
	return tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
}

describe('server rendering', () => {
	it('renders the document without a DOM', () => {
		const session = create_test_session();
		const { body } = render(SveditTest, { props: { session } });

		// Every node in model order, each with its path. The shared story is
		// referenced twice in the body and renders twice.
		const nodes = tags_of_type(body, 'node').map((tag) => [
			attr(tag, 'data-node-id'),
			attr(tag, 'data-path')
		]);
		expect(nodes).toEqual([
			['page_1', 'page_1'],
			['story_1', 'page_1__body__0'],
			['button_1', 'page_1__body__0__buttons__0'],
			['story_1', 'page_1__body__1'],
			['button_1', 'page_1__body__1__buttons__0'],
			['list_1', 'page_1__body__2'],
			['list_item_1', 'page_1__body__2__list_items__0'],
			['list_item_2', 'page_1__body__2__list_items__1']
		]);

		// Arrays and properties carry their paths too.
		expect(tags_of_type(body, 'node_array').map((tag) => attr(tag, 'data-path'))).toEqual([
			'page_1__body',
			'page_1__body__0__buttons',
			'page_1__body__1__buttons',
			'page_1__body__2__list_items'
		]);
		const text_paths = tags_of_type(body, 'text').map((tag) => attr(tag, 'data-path'));
		expect(text_paths).toContain('page_1__body__0__title');
		expect(text_paths).toContain('page_1__body__2__list_items__1__content');
		expect(tags_of_type(body, 'property').map((tag) => attr(tag, 'data-path'))).toContain(
			'page_1__body__0__image'
		);

		// Text content is rendered, not only the empty elements.
		expect(body).toContain('First story description.');
		expect(body).toContain('second list item');

		// The root node always carries its anchor name.
		expect(tags_of_type(body, 'node')[0]).toContain('--node-anchor: --page_1;');

		// Gaps render: one before each array and one after every node.
		const gaps = Array.from(body.matchAll(/data-gap-array-path="page_1__body"/g));
		expect(gaps).toHaveLength(4);
		expect(body).toContain('node-gap');

		// Gap markers are client-only by design: they are gated on a node being
		// near the viewport, which nothing reports during server rendering.
		expect(body).not.toContain('gap-marker');
	});

	// Finding: per-item state (the `first` and `last` node classes) is set only
	// in an effect, which the server never runs, so prerendered nodes in arrays
	// carry neither class until hydration. Not fixed here
	// (ig-model:ssr-initial-item-state).
	it.todo('marks the first and last node of each array');
});
