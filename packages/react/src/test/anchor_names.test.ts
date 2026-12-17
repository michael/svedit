/**
 * Coverage for anchor names and gap positioning in long documents.
 *
 * Every `anchor-name` costs the browser work on each layout pass, so nodes
 * and their properties only carry theirs while near the viewport, while
 * they hold, contain or surround the selection, or as one of the first two
 * nodes of their array. Gaps far from the viewport have no anchor
 * references. Inserting or deleting nodes moves the visibility
 * registrations of the shifted nodes, which must keep their near state.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { hydrateRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { Session } from '@svedit/core';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import SveditContextProbe from './testing_components/SveditContextProbe.js';
import SveditTest from './testing_components/SveditTest.js';
import TogglingStory from './testing_components/TogglingStory.js';
import PairNode from './testing_components/PairNode.js';
import SuspendingStory, { gate } from './testing_components/SuspendingStory.js';
import { pair_schema, pair_document } from '@svedit/demo-shared/src/pair_fixture.js';
import create_test_session from './create_test_session.js';
import { settle, make_story_session, find_buttons_array } from './test_utils.js';
import type { Document } from '../lib/types.js';
import {
	element_at,
	gap_at,
	gap_offset_of,
	marker_at,
	markers_of
} from '@svedit/demo-shared/src/test_dom.js';

const COUNT = 80;
const settle_scroll = () => settle({ rafs: 8, ms: 200 });

/** Build a session whose page body holds `n` paragraphs, with config overrides merged in. */
function make_paragraph_session(n: number, config: Record<string, unknown> = {}) {
	const ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < n; i++) {
		const id = `p_${i}`;
		nodes[id] = {
			id,
			type: 'paragraph',
			content: {
				content: `Paragraph ${i}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore.`,
				marks: [],
				annotations: []
			}
		};
		ids.push(id);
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
			system_components: { ...app_config.system_components, overlays: SveditContextProbe },
			...config
		}
	);
}

/** Resolves after the pending microtasks (React's sync re-renders and the batched measurement). */
async function flush_microtasks(times = 20) {
	for (let i = 0; i < times; i++) await Promise.resolve();
}

const has_anchor = (el: Element | null) =>
	/(?:anchor-name|--node-anchor):\s*--/.test(el?.getAttribute('style') ?? '');
const node_el = (container: HTMLElement, index: number) =>
	element_at(container, `page_1__body__${index}`, 'node');
const text_el = (container: HTMLElement, index: number) =>
	element_at(container, `page_1__body__${index}__content`, 'text');
const gap_el = (container: HTMLElement, offset: number) =>
	gap_at(container, 'page_1__body', offset);

/** Whether an element is in view, or clearly far from it (overscan is 500px). */
function in_view(el: Element | null) {
	const rect = el!.getBoundingClientRect();
	return rect.bottom > 0 && rect.top < window.innerHeight;
}
function far(el: Element | null) {
	const rect = el!.getBoundingClientRect();
	return rect.bottom < -700 || rect.top > window.innerHeight + 700;
}

/** Indexes of the body nodes currently in view. */
function nodes_in_view(container: HTMLElement) {
	const count = element_at(container, 'page_1__body', 'node_array')!.querySelectorAll(
		':scope > [data-type="node"]'
	).length;
	return Array.from({ length: count }, (_, i) => i).filter((i) => in_view(node_el(container, i)));
}

/** Nodes in view carry anchor names, and the gaps between them are positioned. */
function expect_near_state(container: HTMLElement) {
	const visible = nodes_in_view(container);
	expect(visible.length).toBeGreaterThan(1);
	for (const i of visible) {
		expect(has_anchor(node_el(container, i)), `node ${i}`).toBe(true);
		expect(has_anchor(text_el(container, i)), `text ${i}`).toBe(true);
	}
	for (const i of visible.slice(1)) {
		expect(gap_el(container, i)?.classList.contains('positioned'), `gap ${i}`).toBe(true);
	}
}

function insert_paragraph(session: ReturnType<typeof make_paragraph_session>, index: number) {
	const tr = session.tr;
	const id = tr.generate_id();
	tr.create({ id, type: 'paragraph', content: { content: 'New', marks: [], annotations: [] } });
	tr.set_selection({
		type: 'node',
		path: ['page_1', 'body'],
		anchor_offset: index,
		focus_offset: index
	});
	tr.insert_nodes([id]);
	session.apply(tr);
}

describe('Anchor names', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('are only carried by nodes near the viewport', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		expect_near_state(container);
		const last = COUNT - 1;
		expect(far(node_el(container, last))).toBe(true);
		expect(has_anchor(node_el(container, last))).toBe(false);
		expect(has_anchor(text_el(container, last))).toBe(false);
		// Gaps far from the viewport have no anchor references
		expect(gap_el(container, last)?.classList.contains('positioned')).toBe(false);
		expect(gap_el(container, last)?.hasAttribute('style')).toBe(false);
	});

	it('follow the viewport while scrolling, except for the first two nodes', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		window.scrollTo(0, document.documentElement.scrollHeight);
		await settle_scroll();

		expect_near_state(container);
		expect(has_anchor(node_el(container, COUNT - 1))).toBe(true);
		expect(far(node_el(container, 5))).toBe(true);
		expect(has_anchor(node_el(container, 5))).toBe(false);
		// Gap markers measure row gaps with the first two nodes
		expect(has_anchor(node_el(container, 0))).toBe(true);
		expect(has_anchor(node_el(container, 1))).toBe(true);
	});

	it('keep gap markers and the node caret in shape at the tail', async () => {
		// The outcome the first-two rule protects: with the head culled, the
		// markers' anchor references must still resolve, or every marker and
		// the node caret collapse into a sliver
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();
		window.scrollTo(0, document.documentElement.scrollHeight);
		await settle_scroll();
		// Culling took effect (nodes 0 and 1 stay named by design)
		expect(far(node_el(container, 5))).toBe(true);
		expect(has_anchor(node_el(container, 5))).toBe(false);

		const markers = markers_of(container, 'page_1__body');
		expect(markers.length).toBeGreaterThan(1);
		for (const marker of markers) {
			const offset = gap_offset_of(marker);
			expect(marker.getBoundingClientRect().width, `marker ${offset}`).toBeGreaterThan(100);
			const style = marker.getAttribute('style') ?? '';
			// A marker names its nodes by their names, which are their element ids
			const refs = Array.from(style.matchAll(/--_(?:ref|next|f|s):\s*--n-([\w-]+)(?=;|$)/g));
			expect(refs.length, `marker ${offset} references`).toBeGreaterThan(0);
			for (const [, name] of refs) {
				expect(has_anchor(document.getElementById(name)), `marker ${offset} -> ${name}`).toBe(true);
			}
		}

		// The array's flow box reads the first two nodes, which stay named
		const flow = element_at(container, 'page_1__body', 'node_array')!.querySelector(
			':scope > .svedit-array-flow'
		);
		const flow_refs = Array.from(
			(flow?.getAttribute('style') ?? '').matchAll(/--_[fs]:\s*--n-([\w-]+)(?=;|$)/g)
		);
		expect(flow_refs.length, 'flow box references').toBe(2);
		// In a column nothing reads it, so it has no box to look up
		expect(getComputedStyle(flow!).display, 'flow box in a column').toBe('none');
		for (const [, name] of flow_refs) {
			expect(has_anchor(document.getElementById(name)), `flow box -> ${name}`).toBe(true);
		}

		// A mid gap, and the last edge gap (narrowed to the reference gap the
		// flow box measures from the pair)
		for (const offset of [COUNT - 1, COUNT]) {
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: offset,
				focus_offset: offset
			};
			await settle();
			const marker = marker_at(container, 'page_1__body', offset);
			const active = marker?.classList.contains('active') ? marker : null;
			expect(active, `active marker ${offset}`).not.toBeNull();
			expect(active!.getBoundingClientRect().width, `active marker ${offset}`).toBeGreaterThan(100);
			const caret = active!.querySelector('.svedit-caret');
			expect(caret, `caret ${offset}`).not.toBeNull();
			expect(caret!.getBoundingClientRect().width, `caret ${offset}`).toBeGreaterThan(100);
		}
	});

	it('stay on the node holding the selection, wherever it is', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		// The canvas is not focused, so the selection doesn't scroll into view
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 75, 'content'],
			anchor_offset: 2,
			focus_offset: 2
		};
		await settle();

		expect(far(node_el(container, 75))).toBe(true);
		expect(has_anchor(node_el(container, 75))).toBe(true);
		expect(has_anchor(text_el(container, 75))).toBe(true);
		expect(has_anchor(node_el(container, 76))).toBe(false);

		session.selection = null;
		await settle();
		expect(has_anchor(node_el(container, 75))).toBe(false);
		expect(has_anchor(text_el(container, 75))).toBe(false);
	});

	it('stay on selected nodes and the nodes around them', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 70,
			focus_offset: 72
		};
		await settle();

		for (const i of [69, 70, 71, 72])
			expect(has_anchor(node_el(container, i)), `node ${i}`).toBe(true);
		for (const i of [68, 73]) expect(has_anchor(node_el(container, i)), `node ${i}`).toBe(false);
	});

	it('follow their node into nested node arrays', async () => {
		// A story's buttons array and its items follow the story's own name
		const session = make_story_session(3);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		const array_el = find_buttons_array(container) as HTMLElement;
		expect(has_anchor(array_el)).toBe(true);
		const button = array_el.querySelector('[data-type="node"]');
		expect(has_anchor(button)).toBe(true);
	});

	it('keep their near state when nodes are inserted above them', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		for (let i = 0; i < 3; i++) {
			insert_paragraph(session, 2);
			await settle({ rafs: 1, ms: 0 });
		}
		session.selection = null;
		await settle_scroll();

		expect_near_state(container);
		expect(has_anchor(node_el(container, COUNT + 2))).toBe(false);
	});

	it('keep their near state when nodes are split above them', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 1, 'content'],
			anchor_offset: 10,
			focus_offset: 10
		};
		for (let i = 0; i < 4; i++) {
			session.commands.break_text_node.execute();
			await settle({ rafs: 1, ms: 0 });
		}
		session.selection = null;
		await settle_scroll();

		expect_near_state(container);
	});

	it('keep their near state when nodes above them are deleted', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: 3
		};
		session.apply(session.tr.delete_selection());
		await settle();
		session.undo();
		await settle();
		session.redo();
		session.selection = null;
		await settle_scroll();

		expect_near_state(container);
		expect(has_anchor(node_el(container, COUNT - 4))).toBe(false);
	});

	it('are given to nodes inserted in view before the next frame', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		let frames = 0;
		requestAnimationFrame(() => (frames += 1));

		// A run of new nodes, most of them without a measured neighbor
		const ids = Array.from({ length: 6 }, (_, i) => `p_new_${i}`);
		const tr = session.tr;
		for (const id of ids) {
			tr.create({ id, type: 'paragraph', content: { content: id, marks: [], annotations: [] } });
		}
		const body = session.get(['page_1', 'body']).nodes;
		tr.set(['page_1', 'body'], {
			nodes: [...body.slice(0, 2), ...ids, ...body.slice(2)],
			marks: [],
			annotations: []
		});
		session.apply(tr);
		// New nodes are measured right after the update that renders them
		await flush_microtasks();

		expect(frames).toBe(0);
		const inserted = [2, 3, 4, 5, 6, 7].filter((i) => in_view(node_el(container, i)));
		expect(inserted.length).toBeGreaterThan(1);
		for (const i of inserted) {
			expect(has_anchor(node_el(container, i)), `node ${i}`).toBe(true);
			expect(has_anchor(text_el(container, i)), `text ${i}`).toBe(true);
			expect(gap_el(container, i)?.classList.contains('positioned'), `gap ${i}`).toBe(true);
		}
	});

	it('are not given to nodes inserted far from the viewport', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		const body = session.get(['page_1', 'body']).nodes;
		const tr = session.tr;
		tr.create({
			id: 'p_new',
			type: 'paragraph',
			content: { content: 'New', marks: [], annotations: [] }
		});
		tr.set(['page_1', 'body'], {
			nodes: [...body.slice(0, 70), 'p_new', ...body.slice(70)],
			marks: [],
			annotations: []
		});
		session.apply(tr);
		await settle_scroll();

		expect(far(node_el(container, 70))).toBe(true);
		expect(has_anchor(node_el(container, 70))).toBe(false);
		expect(has_anchor(text_el(container, 70))).toBe(false);
		expect(gap_el(container, 70)?.classList.contains('positioned')).toBe(false);
		expect(gap_el(container, 71)?.classList.contains('positioned')).toBe(false);
		expect_near_state(container);
	});

	it('follow the last of several observer entries of a node', async () => {
		// Capture the overscan observer's callback, to deliver entries the
		// way a busy page gets them: several per target in one callback
		const RealObserver = window.IntersectionObserver;
		let overscan: IntersectionObserverCallback | undefined;
		window.IntersectionObserver = class extends RealObserver {
			constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
				super(callback, options);
				if (options?.rootMargin === '500px') overscan = callback;
			}
		};
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session })).finally(() => {
			window.IntersectionObserver = RealObserver;
		});
		await settle();
		expect(overscan).toBeDefined();

		const target = node_el(container, 70)!;
		expect(far(target)).toBe(true);
		const entry = (isIntersecting: boolean) =>
			({ target, isIntersecting, boundingClientRect: target.getBoundingClientRect() }) as never;
		// It came near and went far again before the callback ran
		overscan!([entry(true), entry(false)], {} as IntersectionObserver);
		await settle();
		expect(has_anchor(target)).toBe(false);
		expect(gap_el(container, 71)?.classList.contains('positioned')).toBe(false);
	});

	it('are carried by every node when visibility culling is disabled', async () => {
		const session = make_paragraph_session(COUNT, { visibility_culling: false });
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();

		const last = COUNT - 1;
		expect(far(node_el(container, last))).toBe(true);
		expect(has_anchor(node_el(container, last))).toBe(true);
		expect(has_anchor(text_el(container, last))).toBe(true);
		expect(gap_el(container, last)?.classList.contains('positioned')).toBe(true);
	});
});

describe('A node selection over a long array', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('marks every selected node, and names the near ones and both of its ends', async () => {
		const LONG = 400;
		const session = make_paragraph_session(LONG);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle_scroll();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 0,
			focus_offset: LONG
		};
		await settle_scroll();
		const selected = (index: number) => node_el(container, index)!.hasAttribute('data-selected');
		// Near or far: a consumer's CSS reads the attribute of a node off screen too
		for (let index = 0; index < LONG; index++) expect(selected(index), `node ${index}`).toBe(true);
		// The last node ends the selection, and is named wherever it is
		expect(far(node_el(container, LONG - 1))).toBe(true);
		expect(has_anchor(node_el(container, LONG - 1))).toBe(true);
		// A selected node between the ends is named only near the viewport
		expect(far(node_el(container, 200))).toBe(true);
		expect(has_anchor(node_el(container, 200))).toBe(false);
		// The gaps at both ends keep their box
		expect(gap_el(container, 0)?.classList.contains('selection-endpoint')).toBe(true);
		expect(gap_el(container, LONG)?.classList.contains('selection-endpoint')).toBe(true);
		expect(gap_el(container, 200)?.classList.contains('selection-endpoint')).toBe(false);
		// A selection that shrinks leaves the nodes it no longer holds
		session.selection = {
			type: 'node',
			path: ['page_1', 'body'],
			anchor_offset: 201,
			focus_offset: 203
		};
		await settle_scroll();
		expect(selected(200)).toBe(false);
		expect(selected(201)).toBe(true);
		expect(selected(202)).toBe(true);
		expect(selected(203)).toBe(false);
		expect(gap_el(container, 0)?.classList.contains('selection-endpoint')).toBe(false);
		expect(gap_el(container, 201)?.classList.contains('selection-endpoint')).toBe(true);
		expect(gap_el(container, 203)?.classList.contains('selection-endpoint')).toBe(true);
		for (let index = 0; index < LONG; index++)
			expect(selected(index), `node ${index}`).toBe(index === 201 || index === 202);
		// A selection that leaves the array leaves no node marked
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 2, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle_scroll();
		expect(container.querySelectorAll('[data-selected]').length).toBe(0);
	});
});

describe('A node array put back into the page', () => {
	it('carries the node selection it lies in', async () => {
		const session = make_story_session(6, {
			node_components: { ...app_config.node_components, story: TogglingStory }
		});
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 0, 'buttons'],
			anchor_offset: 1,
			focus_offset: 4
		};
		await settle();
		const marks = () => [
			container.querySelectorAll('[data-type="node"][data-selected]').length,
			container.querySelectorAll('.node-gap.selection-endpoint').length
		];
		expect(marks()).toEqual([3, 2]);
		const toggle = container.querySelector<HTMLElement>('.toggle')!;
		toggle.click();
		await settle();
		expect(marks()).toEqual([0, 0]);
		// The selection did not change, so the array is told nothing on its way back
		toggle.click();
		await settle();
		expect(marks()).toEqual([3, 2]);
	});
});

describe('A node selection that moves between arrays', () => {
	const marks = (container: HTMLElement, array_id: string) => [
		Array.from(
			container.querySelectorAll(
				`[data-array-id="${array_id}"] > [data-type="node"][data-selected]`
			),
			(el) => el.id
		),
		container.querySelectorAll(`[data-array-id="${array_id}"] > .node-gap.selection-endpoint`)
			.length
	];

	it('leaves no mark in the other copy of a shared node', async () => {
		const session = create_test_session();
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		// The story is in the body twice, each copy with its own array of one button
		const select = (copy: number) => {
			session.selection = {
				type: 'node',
				path: ['page_1', 'body', copy, 'buttons'],
				anchor_offset: 0,
				focus_offset: 1
			};
		};
		select(1);
		await settle();
		expect(marks(container, 'story_1__buttons')).toEqual([[], 0]);
		expect(marks(container, 'story_1__1__buttons')).toEqual([['button_1__1'], 2]);
		select(0);
		await settle();
		expect(marks(container, 'story_1__buttons')).toEqual([['button_1'], 2]);
		expect(marks(container, 'story_1__1__buttons')).toEqual([[], 0]);
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'title'],
			anchor_offset: 0,
			focus_offset: 0
		};
		await settle();
		expect(marks(container, 'story_1__buttons')).toEqual([[], 0]);
		expect(marks(container, 'story_1__1__buttons')).toEqual([[], 0]);
	});

	it('leaves no mark in the other array of one node', async () => {
		const session = new Session(
			pair_schema,
			pair_document() as never,
			{
				...app_config,
				node_components: { ...app_config.node_components, pair: PairNode }
			} as never
		);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		const select = (property: string) => {
			session.selection = {
				type: 'node',
				path: ['page_1', 'body', 0, property],
				anchor_offset: 0,
				focus_offset: 2
			};
		};
		select('second');
		await settle();
		expect(marks(container, 'pair_1__first')).toEqual([[], 0]);
		expect(marks(container, 'pair_1__second')).toEqual([['b_0', 'b_1'], 2]);
		select('first');
		await settle();
		expect(marks(container, 'pair_1__first')).toEqual([['a_0', 'a_1'], 2]);
		expect(marks(container, 'pair_1__second')).toEqual([[], 0]);
		session.selection = null;
		await settle();
		expect(marks(container, 'pair_1__first')).toEqual([[], 0]);
		expect(marks(container, 'pair_1__second')).toEqual([[], 0]);
	});
});

describe('A node selection read while React renders', () => {
	const story_selection = {
		type: 'node' as const,
		path: ['page_1', 'body', 0, 'buttons'],
		anchor_offset: 1,
		focus_offset: 4
	};

	it('is not kept from a render that suspended', async () => {
		const session = make_story_session(6, {
			node_components: { ...app_config.node_components, story: SuspendingStory }
		});
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		session.selection = story_selection;
		await settle();
		expect(container.querySelectorAll('[data-type="node"][data-selected]').length).toBe(3);
		const toggle = container.querySelector<HTMLElement>('.toggle')!;
		toggle.click();
		await settle();
		// The array renders again beside a sibling that suspends, with the
		// selection still on its buttons, and that render is thrown away
		let open_gate = () => {};
		gate.pending = new Promise((resolve) => (open_gate = resolve));
		toggle.click();
		await settle();
		session.selection = null;
		await settle();
		gate.pending = null;
		open_gate();
		// React holds a retry back for a moment after showing a fallback
		await settle({ rafs: 3, ms: 800 });
		expect(find_buttons_array(container)).not.toBeNull();
		expect(container.querySelectorAll('[data-selected]').length).toBe(0);
		expect(container.querySelectorAll('.node-gap.selection-endpoint').length).toBe(0);
	});

	it('hydrates the server markup of a node selection without a mismatch', async () => {
		const session = make_story_session(6);
		session.selection = story_selection;
		const element = createElement(SveditTest, { session });
		const container = document.createElement('div');
		document.body.append(container);
		container.innerHTML = renderToString(element);
		expect(container.querySelectorAll('[data-type="node"][data-selected]').length).toBe(3);
		const errors: unknown[][] = [];
		const console_error = console.error;
		console.error = (...args: unknown[]) => void errors.push(args);
		const root = hydrateRoot(container, element, {
			onRecoverableError: (error) => void errors.push([error])
		});
		try {
			await settle();
			expect(errors).toEqual([]);
			expect(container.querySelectorAll('[data-type="node"][data-selected]').length).toBe(3);
			expect(container.querySelectorAll('.node-gap.selection-endpoint').length).toBe(2);
		} finally {
			console.error = console_error;
			root.unmount();
			container.remove();
		}
	});
});
