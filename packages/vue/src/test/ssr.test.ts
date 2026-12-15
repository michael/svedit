/**
 * The editor renders on the server (vue/server-renderer). A throw that happens only
 * there is invisible to the browser suites. Runs in the `ssr` project
 * (vitest.config.ts), a node environment without a DOM.
 */
import { describe, it, expect } from 'vitest';
import { createSSRApp } from 'vue';
import { renderToString } from 'vue/server-renderer';
import SveditTest from './testing_components/SveditTest.vue';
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
	it('renders the document without a DOM', async () => {
		const session = create_test_session();
		const body = await renderToString(createSSRApp(SveditTest, { session }));

		// Every node in model order, each with its name as its element id. The
		// shared story is referenced twice in the body and renders twice: the
		// second copy and the nodes in it are named `<id>__1`.
		const nodes = tags_of_type(body, 'node').map((tag) => [
			attr(tag, 'data-node-id'),
			attr(tag, 'id')
		]);
		expect(nodes).toEqual([
			['page_1', 'page_1'],
			['story_1', 'story_1'],
			['button_1', 'button_1'],
			['story_1', 'story_1__1'],
			['button_1', 'button_1__1'],
			['list_1', 'list_1'],
			['list_item_1', 'list_item_1'],
			['list_item_2', 'list_item_2']
		]);

		// Arrays carry their id, and no element carries a path.
		expect(tags_of_type(body, 'node_array').map((tag) => attr(tag, 'data-array-id'))).toEqual([
			'page_1__body',
			'story_1__buttons',
			'story_1__1__buttons',
			'list_1__list_items'
		]);
		expect(body).not.toContain('data-path');
		expect(tags_of_type(body, 'text').length).toBeGreaterThan(0);
		expect(tags_of_type(body, 'property').length).toBeGreaterThan(0);

		// Text content is rendered, not only the empty elements.
		expect(body).toContain('First story description.');
		expect(body).toContain('second list item');

		// The root node always carries its anchor name.
		expect(tags_of_type(body, 'node')[0]).toMatch(/--node-anchor:\s*--n-page_1;/);

		// Gaps render: one before each array and one after every node.
		const gaps = Array.from(body.matchAll(/class="node-gap[ "]/g));
		expect(gaps).toHaveLength(11);

		// Gap markers are client-only by design: they are gated on a node being
		// near the viewport, which nothing reports during server rendering.
		expect(body).not.toContain('gap-marker');
	});

	// The first and last classes are rendered, not set in an effect, so the
	// prerendered nodes carry them before hydration.
	it('marks the first and last node of each array', async () => {
		const session = create_test_session();
		const body = await renderToString(createSSRApp(SveditTest, { session }));
		const edges = tags_of_type(body, 'node').map((tag) => {
			const classes = (attr(tag, 'class') ?? '').split(/\s+/);
			return [attr(tag, 'id'), classes.includes('first'), classes.includes('last')];
		});
		expect(edges).toEqual([
			['page_1', false, false],
			['story_1', true, false],
			['button_1', true, true],
			['story_1__1', false, false],
			['button_1__1', true, true],
			['list_1', false, true],
			['list_item_1', true, false],
			['list_item_2', false, true]
		]);
	});

	// A node selection is marked in the markup, not in an effect, so the
	// prerendered page shows it before hydration.
	it('marks the nodes and the gaps of a node selection', async () => {
		const session = create_test_session();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 3
		};
		const body = await renderToString(createSSRApp(SveditTest, { session }));
		const selected = tags_of_type(body, 'node')
			.filter((tag) => /\sdata-selected[\s=>]/.test(tag))
			.map((tag) => attr(tag, 'id'));
		expect(selected).toEqual(['story_1__1', 'list_1']);
		expect(Array.from(body.matchAll(/class="node-gap [^"]*selection-endpoint/g))).toHaveLength(2);
	});
});
