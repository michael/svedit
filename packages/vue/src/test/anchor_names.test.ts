/**
 * Coverage for anchor names and gap positioning in long documents.
 *
 * Every `anchor-name` costs the browser work on each layout pass, so nodes
 * and their properties only carry theirs while near the viewport, while
 * they hold, contain or surround the selection, or as one of the first two
 * nodes of their array. Gaps far from the viewport have no anchor
 * references. Inserting or deleting nodes moves the visibility
 * registrations of the shifted nodes, which must keep their near state.
 *
 * Mirrors the Svelte binding's anchor_names test.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { nextTick as tick } from 'vue';
import { render } from 'vitest-browser-vue';
import Session from '../lib/Session.js';
import { app_config } from '../routes/demo_config.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import SveditTest from './testing_components/SveditTest.vue';
import SveditContextProbe from './testing_components/SveditContextProbe.vue';
import { settle } from './test_utils.js';
import type { Document } from '../lib/types.js';

/** Build a session whose page body holds `n` paragraphs, with config overrides. */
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

const COUNT = 80;
const settle_scroll = () => settle({ rafs: 8, ms: 200 });

const has_anchor = (el: Element | null) =>
	/(?:anchor-name|--node-anchor):\s*--/.test(el?.getAttribute('style') ?? '');
const node_el = (container: HTMLElement, index: number) =>
	container.querySelector(`[data-path="page_1__body__${index}"][data-type="node"]`);
const text_el = (container: HTMLElement, index: number) =>
	container.querySelector(`[data-path="page_1__body__${index}__content"][data-type="text"]`);
const gap_el = (container: HTMLElement, offset: number) =>
	container.querySelector(
		`.node-gap[data-gap-array-path="page_1__body"][data-gap-offset="${offset}"]`
	);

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
	const count = container.querySelectorAll(
		'[data-path^="page_1__body__"][data-type="node"]'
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
		const { container } = await render(SveditTest, { props: { session } });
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
		const { container } = await render(SveditTest, { props: { session } });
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
		const { container } = await render(SveditTest, { props: { session } });
		await settle_scroll();
		window.scrollTo(0, document.documentElement.scrollHeight);
		await settle_scroll();
		// Culling took effect (nodes 0 and 1 stay named by design)
		expect(far(node_el(container, 5))).toBe(true);
		expect(has_anchor(node_el(container, 5))).toBe(false);

		const markers = container.querySelectorAll<HTMLElement>(
			'.gap-marker[data-gap-array-path="page_1__body"]'
		);
		expect(markers.length).toBeGreaterThan(1);
		for (const marker of markers) {
			const offset = marker.dataset.gapOffset;
			expect(marker.getBoundingClientRect().width, `marker ${offset}`).toBeGreaterThan(100);
			const style = marker.getAttribute('style') ?? '';
			const refs = Array.from(style.matchAll(/--_(?:ref|next|f|s):\s*--page_1__body__(\d+)(?=;)/g));
			expect(refs.length, `marker ${offset} references`).toBeGreaterThan(0);
			for (const [, index] of refs) {
				expect(has_anchor(node_el(container, Number(index))), `marker ${offset} -> ${index}`).toBe(
					true
				);
			}
		}

		// The array's flow box reads the first two nodes, which stay named
		const flow = container.querySelector('[data-path="page_1__body"] > .svedit-array-flow');
		const flow_refs = Array.from(
			(flow?.getAttribute('style') ?? '').matchAll(/--_[fs]:\s*--page_1__body__(\d+)(?=;|$)/g)
		);
		expect(flow_refs.length, 'flow box references').toBe(2);
		// In a column nothing reads it, so it has no box to look up
		expect(getComputedStyle(flow!).display, 'flow box in a column').toBe('none');
		for (const [, index] of flow_refs) {
			expect(has_anchor(node_el(container, Number(index))), `flow box -> ${index}`).toBe(true);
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
			const active = container.querySelector<HTMLElement>(
				`.gap-marker.active[data-gap-array-path="page_1__body"][data-gap-offset="${offset}"]`
			);
			expect(active, `active marker ${offset}`).not.toBeNull();
			expect(active!.getBoundingClientRect().width, `active marker ${offset}`).toBeGreaterThan(100);
			const caret = active!.querySelector('.caret');
			expect(caret, `caret ${offset}`).not.toBeNull();
			expect(caret!.getBoundingClientRect().width, `caret ${offset}`).toBeGreaterThan(100);
		}
	});

	it('stay on the node holding the selection, wherever it is', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(SveditTest, { props: { session } });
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
	});

	it('stay on selected nodes and the nodes around them', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(SveditTest, { props: { session } });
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

	it('keep their near state when nodes are inserted above them', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(SveditTest, { props: { session } });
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
		const { container } = await render(SveditTest, { props: { session } });
		await settle_scroll();

		// Each split inserts a node whose element registers before the
		// element it displaced has moved on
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
		const { container } = await render(SveditTest, { props: { session } });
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
		const { container } = await render(SveditTest, { props: { session } });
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
		await tick();
		await tick();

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
		const { container } = await render(SveditTest, { props: { session } });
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
		const { container } = await render(SveditTest, { props: { session } }).finally(() => {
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

	it('are carried by the properties and node arrays of a node while it carries its own', async () => {
		const session = make_paragraph_session(COUNT);
		// A story with buttons at the end of the body
		const tr = session.tr;
		tr.create({
			id: 'btn_1',
			type: 'button',
			content: { content: 'Action', marks: [], annotations: [] },
			href: '#'
		});
		tr.create({
			id: 'story_1',
			type: 'story',
			layout: 'image-left',
			image: '',
			title: { content: 'Far story', marks: [], annotations: [] },
			description: { content: 'desc', marks: [], annotations: [] },
			buttons: { nodes: ['btn_1'], marks: [], annotations: [] }
		});
		const body = session.get(['page_1', 'body']).nodes;
		tr.set(['page_1', 'body'], { nodes: [...body, 'story_1'], marks: [], annotations: [] });
		session.apply(tr);
		const { container } = await render(SveditTest, { props: { session } });
		await settle_scroll();

		const story = node_el(container, COUNT);
		const parts = () => [
			story!.querySelector('[data-path="page_1__body__80__title"]'),
			story!.querySelector('[data-path="page_1__body__80__image"][data-type="property"]'),
			story!.querySelector('[data-path="page_1__body__80__buttons"][data-type="node_array"]'),
			story!.querySelector('[data-path="page_1__body__80__buttons__0"][data-type="node"]')
		];
		expect(far(story)).toBe(true);
		expect(has_anchor(story)).toBe(false);
		for (const el of parts()) {
			expect(el).not.toBeNull();
			expect(has_anchor(el), el!.getAttribute('data-path')!).toBe(false);
		}

		window.scrollTo(0, document.documentElement.scrollHeight);
		await settle_scroll();
		expect(has_anchor(story)).toBe(true);
		for (const el of parts()) expect(has_anchor(el), el!.getAttribute('data-path')!).toBe(true);
	});

	it('are carried by every node when visibility culling is disabled', async () => {
		const session = make_paragraph_session(COUNT, { visibility_culling: false });
		const { container } = await render(SveditTest, { props: { session } });
		await settle_scroll();

		const last = COUNT - 1;
		expect(far(node_el(container, last))).toBe(true);
		expect(has_anchor(node_el(container, last))).toBe(true);
		expect(has_anchor(text_el(container, last))).toBe(true);
		expect(gap_el(container, last)?.classList.contains('positioned')).toBe(true);
	});
});
