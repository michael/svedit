/**
 * The visibility registry registers nodes by item key (the node's name),
 * not by path. An insert shifts the paths of every node after
 * it, and of every node array inside them, but none of them registers
 * again: only the new node is measured.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-vue';
import Session from '../lib/Session.js';
import { app_config } from '../routes/demo_config.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import SveditTest from './testing_components/SveditTest.vue';
import SveditContextProbe from './testing_components/SveditContextProbe.vue';
import { settle } from './test_utils.js';
import type { Document } from '../lib/types.js';
import { element_at } from '@svedit/demo-shared/src/test_dom.js';

const COUNT = 40;

/** A story with three buttons, followed by `n` paragraphs. */
function make_session() {
	const nodes: Document['nodes'] = {};
	const ids: string[] = ['story_1'];
	for (let i = 0; i < 3; i++) {
		nodes[`btn_${i}`] = {
			id: `btn_${i}`,
			type: 'button',
			content: { content: `Action ${i}`, marks: [], annotations: [] },
			href: '#'
		};
	}
	nodes.story_1 = {
		id: 'story_1',
		type: 'story',
		layout: 'image-left',
		image: '',
		title: { content: 'Story', marks: [], annotations: [] },
		description: { content: 'desc', marks: [], annotations: [] },
		buttons: { nodes: ['btn_0', 'btn_1', 'btn_2'], marks: [], annotations: [] }
	};
	for (let i = 0; i < COUNT; i++) {
		nodes[`p_${i}`] = {
			id: `p_${i}`,
			type: 'paragraph',
			content: { content: `Paragraph ${i}`, marks: [], annotations: [] }
		};
		ids.push(`p_${i}`);
	}
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: ids, marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return new Session(
		document_schema,
		{ document_id: 'page_1', nodes },
		{
			...app_config,
			system_components: { ...app_config.system_components, overlays: SveditContextProbe }
		}
	);
}

function insert_paragraph(session: Session<any>, id: string, offset: number) {
	const tr = session.tr;
	tr.create({ id, type: 'paragraph', content: { content: 'New', marks: [], annotations: [] } });
	tr.selection = {
		type: 'node',
		path: ['page_1', 'body'],
		anchor_offset: offset,
		focus_offset: offset
	};
	expect(tr.insert_nodes([id])).toBeTruthy();
	session.apply(tr);
}

// The node elements whose rect was read, by node id
let rect_reads: string[] = [];
const real_get_rect = Element.prototype.getBoundingClientRect;

describe('Visibility registry', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
		rect_reads = [];
		Element.prototype.getBoundingClientRect = function (this: Element) {
			if (this.getAttribute('data-type') === 'node') {
				rect_reads.push(this.getAttribute('data-node-id') ?? '');
			}
			return real_get_rect.call(this);
		};
	});

	afterEach(() => {
		Element.prototype.getBoundingClientRect = real_get_rect;
	});

	it('measures only the new node when nodes shift', async () => {
		const session = make_session();
		const { container } = await render(SveditTest, { props: { session } });
		await settle();
		// Every node was measured on mount
		expect(rect_reads).toContain('p_0');
		expect(rect_reads).toContain('btn_0');
		rect_reads = [];

		insert_paragraph(session, 'p_new', 0);
		await settle();

		expect(element_at(container, 'page_1__body__1__buttons__0', 'node')).not.toBeNull();
		expect(rect_reads).toEqual(['p_new']);
	});

	it('keeps the near state of shifted nodes and node arrays', async () => {
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		const ctx = (globalThis as any).__svedit_ctx_for_test;
		const registry = ctx.visibility_registry;
		const near_body = () => [...registry.get_array_indices('page_1__body')].sort((a, b) => a - b);
		const near_buttons = (path: string) =>
			[...registry.get_array_indices(path)].sort((a, b) => a - b);
		const before = near_body();
		expect(before.slice(0, 3)).toEqual([0, 1, 2]);
		expect(near_buttons('page_1__body__0__buttons')).toEqual([0, 1, 2]);

		insert_paragraph(session, 'p_new', 0);
		await settle();

		// The new node is near too, and every index moved up by one (the last
		// one may have moved out of the overscan)
		const after = near_body();
		expect(after).toContain(0);
		for (const index of before.slice(0, -1)) expect(after).toContain(index + 1);
		expect(after).not.toContain(before.at(-1)! + 2);
		expect(near_buttons('page_1__body__1__buttons')).toEqual([0, 1, 2]);
		expect(near_buttons('page_1__body__0__buttons')).toEqual([]);
		expect(registry.edge_map.get('page_1__body__1__buttons')).toEqual({ first: true, last: true });
		expect(registry.edge_map.has('page_1__body__0__buttons')).toBe(false);
	});
});

describe('the registry of an editor that is gone', () => {
	it('leaves no window listener behind when an element still attaches', async () => {
		const listeners = new Set<unknown>();
		const add = window.addEventListener;
		const remove = window.removeEventListener;
		window.addEventListener = function (this: Window, ...args: Parameters<typeof add>) {
			if (args[0] === 'resize') listeners.add(args[1]);
			return add.apply(this, args);
		} as typeof add;
		window.removeEventListener = function (this: Window, ...args: Parameters<typeof remove>) {
			if (args[0] === 'resize') listeners.delete(args[1]);
			return remove.apply(this, args);
		} as typeof remove;
		try {
			const session = make_session();
			const { unmount } = await render(SveditTest, { props: { session } });
			await settle();
			const registry = (globalThis as any).__svedit_ctx_for_test.visibility_registry;
			// The registry needs no window listener: nothing of it reads the layout on a resize
			expect(listeners.size, 'while mounted').toBe(0);
			await unmount();
			await settle();
			expect(listeners.size, 'after the unmount').toBe(0);
			const detach = registry.track_node(null, 'late')(document.createElement('div'));
			detach();
			expect(listeners.size, 'after a late attachment').toBe(0);
		} finally {
			window.addEventListener = add;
			window.removeEventListener = remove;
		}
	});
});
