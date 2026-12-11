/**
 * Render counts: a change re-renders only the subtrees it touches.
 *
 * Vue re-renders a child component whenever one of its props changes by
 * identity. Node paths are built from the parent's path, so a fresh root
 * path array, or a fresh `[...path, index]` for an unchanged child, would
 * re-render every node below it. Each paragraph is wrapped in a counting
 * component that records its renders by path, and each node gap in one
 * that counts its renders.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { defineComponent, h } from 'vue';
import type { PropType } from 'vue';
import { render } from 'vitest-browser-vue';
import { serialize_path } from '@svedit/core';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import Session from '../lib/Session.js';
import { app_config } from '../routes/demo_config.js';
import Paragraph from '../routes/components/Paragraph.vue';
import NodeGap from '../lib/NodeGap.vue';
import SveditTest from './testing_components/SveditTest.vue';
import SveditContextProbe from './testing_components/SveditContextProbe.vue';
import { settle } from './test_utils.js';
import { item_keys as compute_item_keys } from '../lib/vue_utils.js';
import type { Document, DocumentPath, NodeId } from '../lib/types.js';

const COUNT = 20;

let renders = new Map<string, number>();
let gap_renders = 0;

// Two small counting wrappers, local to these tests
/* eslint-disable vue/one-component-per-file */
const CountingParagraph = defineComponent({
	name: 'CountingParagraph',
	inheritAttrs: false,
	props: { path: { type: Array as PropType<DocumentPath>, required: true } },
	setup(props, { attrs }) {
		return () => {
			const key = serialize_path(props.path);
			renders.set(key, (renders.get(key) ?? 0) + 1);
			return h(Paragraph, { ...attrs, path: props.path });
		};
	}
});

const CountingGap = defineComponent({
	name: 'CountingGap',
	inheritAttrs: false,
	setup(_, { attrs }) {
		return () => {
			gap_renders += 1;
			return h(NodeGap as any, attrs);
		};
	}
});

function make_session() {
	const ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < COUNT; i++) {
		const id = `p_${i}`;
		nodes[id] = {
			id,
			type: 'paragraph',
			content: { content: `Paragraph ${i}`, marks: [], annotations: [] }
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
			node_components: { ...app_config.node_components, paragraph: CountingParagraph },
			system_components: {
				...app_config.system_components,
				overlays: SveditContextProbe,
				node_gap: CountingGap
			}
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

/** Renders per paragraph path since the last reset, zero entries left out. */
function rendered_paths() {
	return [...renders.entries()].filter(([, count]) => count > 0).map(([path]) => path);
}

describe('render counts', () => {
	beforeEach(() => {
		renders = new Map();
		gap_renders = 0;
	});

	it('mounts every paragraph once', async () => {
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		expect(renders.size).toBe(COUNT);
		for (const count of renders.values()) expect(count).toBe(1);
	});

	it('typing in one paragraph re-renders no paragraph with an inline root path', async () => {
		// SveditTest passes `:path="[session.doc.document_id]"`, a fresh
		// array on every document change
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		renders = new Map();
		gap_renders = 0;

		session.selection = {
			type: 'text',
			path: ['p_5', 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		const tr = session.tr;
		tr.insert_text('X');
		session.apply(tr);
		await settle();

		expect(session.get(['p_5', 'content']).content).toBe('XParagraph 5');
		// The edited paragraph's text property updates itself; its
		// paragraph component and the gaps have no reason to render again
		expect(rendered_paths()).toEqual([]);
		expect(gap_renders).toBe(0);
	});

	it('inserting at the end re-renders no existing paragraph', async () => {
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		renders = new Map();
		gap_renders = 0;

		insert_paragraph(session, 'p_new', COUNT);
		await settle();

		// Only the new paragraph renders
		expect(rendered_paths()).toEqual([`page_1__body__${COUNT}`]);
	});

	it('an edit to the page node re-renders no paragraph', async () => {
		// The page renders again and builds a new body path array, equal to
		// the previous one
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		renders = new Map();
		gap_renders = 0;

		const tr = session.tr;
		tr.set(['page_1', 'keywords'], ['svedit']);
		session.apply(tr);
		await settle();

		expect(rendered_paths()).toEqual([]);
	});

	it('inserting at 0 renders each paragraph once, at its new index', async () => {
		// Every index shifts, so every paragraph renders, but only once
		const session = make_session();
		await render(SveditTest, { props: { session } });
		await settle();
		renders = new Map();
		gap_renders = 0;

		insert_paragraph(session, 'p_new', 0);
		await settle();

		expect(renders.size).toBe(COUNT + 1);
		for (const count of renders.values()) expect(count).toBe(1);
	});

	it('keys items by id and occurrence', async () => {
		const session = make_session();
		const { container } = await render(SveditTest, { props: { session } });
		await settle();

		const tr = session.tr;
		tr.set(BODY, { nodes: ['p_0', 'p_3', 'p_1', 'p_3', 'p_0'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(item_keys(container)).toEqual(['p_0:0', 'p_3:0', 'p_1:0', 'p_3:1', 'p_0:1']);
	});

	it('renders a node referenced twice in one array at both positions', async () => {
		const session = make_session();
		const { container } = await render(SveditTest, { props: { session } });
		await settle();

		const tr = session.tr;
		tr.set(BODY, { nodes: ['p_0', 'p_3', 'p_1', 'p_3', 'p_0'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect_body_matches(container, session);

		// Both occurrences show an edit of the node
		session.selection = {
			type: 'text',
			path: [...BODY, 4, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		session.apply(session.tr.insert_text('Edited '));
		await settle();
		expect_body_matches(container, session);
		expect(
			[...container.querySelectorAll('[data-node-id="p_0"] [data-type="text"]')].map(
				(el) => el.textContent
			)
		).toEqual(['Edited Paragraph 0', 'Edited Paragraph 0']);

		// Removing the first occurrence leaves the second one rendered
		session.selection = null;
		const remove = session.tr;
		remove.set(BODY, { nodes: ['p_3', 'p_1', 'p_3', 'p_0'], marks: [], annotations: [] });
		session.apply(remove);
		await settle();
		expect_body_matches(container, session);
		expect(item_keys(container)).toEqual(['p_3:0', 'p_1:0', 'p_3:1', 'p_0:0']);
	});

	it('keeps node elements while their indexes shift', async () => {
		const session = make_session();
		const { container } = await render(SveditTest, { props: { session } });
		await settle();
		const before = body_node_elements(container);

		insert_paragraph(session, 'p_new', 0);
		await settle();

		const after = body_node_elements(container);
		expect(after.slice(1)).toEqual(before);
		expect_body_matches(container, session);
	});
});

const BODY: DocumentPath = ['page_1', 'body'];

function body_node_elements(container: Element) {
	const body = container.querySelector('[data-type="node_array"][data-path="page_1__body"]')!;
	return [...body.querySelectorAll<HTMLElement>(':scope > [data-type="node"]')];
}

/** The keys Vue rendered the body's items with, read from the dev-mode instances. */
function item_keys(container: Element) {
	return body_node_elements(container).map((el) => {
		let instance = (el as any).__vueParentComponent;
		while (instance && instance.parent?.type.name !== 'NodeArrayProperty') {
			instance = instance.parent;
		}
		return instance?.vnode.key;
	});
}

/** Checks node order, paths, text and gap offsets of the body against the model. */
function expect_body_matches(container: Element, session: Session<any>) {
	const ids: string[] = session.get(BODY).nodes;
	const node_els = body_node_elements(container);
	expect(node_els.map((el) => el.dataset.nodeId)).toEqual(ids);
	node_els.forEach((el, index) => {
		expect(el.dataset.path).toBe(`page_1__body__${index}`);
		const text_el = el.querySelector('[data-type="text"]');
		expect(text_el?.getAttribute('data-path')).toBe(`page_1__body__${index}__content`);
		expect(text_el?.textContent).toBe(session.get([...BODY, index, 'content']).content);
		const gap = el.previousElementSibling as HTMLElement;
		expect(gap.classList.contains('node-gap')).toBe(true);
		expect(gap.dataset.gapOffset).toBe(String(index));
	});
}

describe('item_keys', () => {
	it('keys each item by id and occurrence', () => {
		expect(compute_item_keys(['a', 'b', 'a', 'c', 'a', 'b'])).toEqual([
			'a:0',
			'b:0',
			'a:1',
			'c:0',
			'a:2',
			'b:1'
		]);
		expect(compute_item_keys([])).toEqual([]);
	});

	it('reads every id once', () => {
		// Counting earlier occurrences per item reads O(n²) ids: 50 million
		// reads for 10,000 items. One pass reads each id once.
		const n = 10_000;
		const ids: NodeId[] = Array.from({ length: n }, (_, i) => `n_${i % 100}`);
		let reads = 0;
		const counted = new Proxy(ids, {
			get(target, property, receiver) {
				if (typeof property === 'string' && /^\d+$/.test(property)) reads += 1;
				return Reflect.get(target, property, receiver);
			}
		});
		const keys = compute_item_keys(counted);
		expect(keys.length).toBe(n);
		expect(keys[n - 1]).toBe(`n_99:${n / 100 - 1}`);
		expect(reads).toBeLessThanOrEqual(n);
	});
});
