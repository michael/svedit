/**
 * A component opens the child that holds the selection from CSS alone
 * (README, "Revealing hidden children while editing"). A node selection or a
 * node caret on a tab strip marks the strip's array, never a tab, so the
 * tabs cannot tell from a focused property which panel to open. Nodes carry
 * `data-selected` inside a node selection, `data-caret-after` right before a
 * node caret and `data-caret-before` right after it. A tab strip opens the
 * last tab of a node selection, and next to a node caret the tab before it; a
 * column (an accordion, tabs stacked on a narrow screen) opens the child
 * after the caret, below its gap, so the gap stays where it was clicked.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { page } from 'vitest/browser';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import type { Document, DocumentNode, DocumentPath } from '../lib/types.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import { settle, t, arr } from './test_utils.js';

/** A page with three tabs and three accordion items, placed in the body as in the playground. */
function make_reveal_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const tabs = ['a', 'b', 'c'].map((x) =>
		add({
			id: `tab_${x}`,
			type: 'tab',
			label: t(`Tab ${x}`),
			content: arr([add({ id: `tab_${x}_p`, type: 'paragraph', content: t(`Panel ${x}`) })])
		})
	);
	const items = ['a', 'b', 'c'].map((x) =>
		add({
			id: `item_${x}`,
			type: 'accordion_item',
			question: t(`Question ${x}`),
			answer: arr([add({ id: `answer_${x}`, type: 'paragraph', content: t(`Answer ${x}`) })])
		})
	);
	const body = [
		add({ id: 'p_1', type: 'paragraph', content: t('Before.') }),
		add({ id: 'tabs_1', type: 'tabs', items: arr(tabs) }),
		...items
	];
	add({ id: 'page_1', type: 'playground', body: arr(body) });
	const doc: Document = { document_id: 'page_1', nodes };
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

describe('revealing the child that holds the selection', () => {
	const tabs_path: DocumentPath = ['page_1', 'body', 1, 'items'];
	const body_path: DocumentPath = ['page_1', 'body'];

	// Tabs and accordion items are <details>: a closed one hides its content
	// with content-visibility, which checkVisibility sees on the way up.
	function open_tabs(container: HTMLElement) {
		return ['tab_a', 'tab_b', 'tab_c'].filter((id) =>
			(
				container.querySelector(`[data-node-id="${id}"] > .pg-tab-panel`) as HTMLElement
			).checkVisibility()
		);
	}
	function open_items(container: HTMLElement) {
		return ['item_a', 'item_b', 'item_c'].filter((id) =>
			(
				container.querySelector(`[data-node-id="${id}"] > .pg-accordion-answer`) as HTMLElement
			).checkVisibility()
		);
	}

	async function check_tabs(expected: Record<string, string[]>) {
		const session = make_reveal_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const select = async (anchor_offset: number, focus_offset: number) => {
			session.selection = { type: 'node', path: tabs_path, anchor_offset, focus_offset };
			await settle();
			return open_tabs(container);
		};
		const result: Record<string, string[]> = {};

		// Open the second tab, so every result below shows the selection
		// overriding the view-mode group, not agreeing with it.
		(container.querySelector('[data-node-id="tab_b"]') as HTMLDetailsElement).open = true;
		await settle();
		result['nothing selected: the group'] = open_tabs(container);
		result['the last tab selected'] = await select(2, 3);
		result['a middle tab selected'] = await select(1, 2);
		result['caret after the last tab'] = await select(3, 3);
		result['caret between two tabs'] = await select(2, 2);
		result['caret before the first tab'] = await select(0, 0);
		result['a range: its last tab'] = await select(0, 2);
		result['a backward range: its last tab'] = await select(3, 1);

		session.selection = {
			type: 'text',
			path: [...tabs_path, 2, 'label'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await settle();
		result['a text caret in a label'] = open_tabs(container);

		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 1,
			focus_offset: 2
		};
		await settle();
		result['the whole tab strip selected: the group'] = open_tabs(container);
		expect(result).toEqual(expected);
	}

	it('a tab strip opens the selected tab, and the tab before a node caret', async () => {
		await page.viewport(1024, 768);
		try {
			await check_tabs({
				'nothing selected: the group': ['tab_b'],
				'the last tab selected': ['tab_c'],
				'a middle tab selected': ['tab_b'],
				'caret after the last tab': ['tab_c'],
				'caret between two tabs': ['tab_b'],
				'caret before the first tab': ['tab_a'],
				'a range: its last tab': ['tab_b'],
				'a backward range: its last tab': ['tab_c'],
				'a text caret in a label': ['tab_c'],
				'the whole tab strip selected: the group': ['tab_b']
			});
		} finally {
			await page.viewport(414, 896);
		}
	});

	it('stacked tabs open the tab after a node caret, below its gap', async () => {
		await page.viewport(414, 896);
		await check_tabs({
			'nothing selected: the group': ['tab_b'],
			'the last tab selected': ['tab_c'],
			'a middle tab selected': ['tab_b'],
			'caret after the last tab': [],
			'caret between two tabs': ['tab_c'],
			'caret before the first tab': ['tab_a'],
			'a range: its last tab': ['tab_b'],
			'a backward range: its last tab': ['tab_c'],
			'a text caret in a label': ['tab_c'],
			'the whole tab strip selected: the group': ['tab_b']
		});
	});

	it('an accordion opens the selected items, and the item after a node caret', async () => {
		const session = make_reveal_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const select = async (anchor_offset: number, focus_offset: number) => {
			// The items follow the paragraph and the tabs in the body
			session.selection = {
				type: 'node',
				path: body_path,
				anchor_offset: anchor_offset + 2,
				focus_offset: focus_offset + 2
			};
			await settle();
			return open_items(container);
		};

		expect(open_items(container), 'nothing selected').toEqual([]);
		expect(await select(1, 1), 'caret between two items').toEqual(['item_b']);
		expect(await select(0, 0), 'caret before the first item').toEqual(['item_a']);
		expect(await select(3, 3), 'caret after the last item').toEqual([]);
		expect(await select(1, 3), 'two items selected').toEqual(['item_b', 'item_c']);
	});
});
