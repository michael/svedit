/**
 * The visibility registry registers nodes by item key (the node's name),
 * never by path or index. Inserting a node above others only
 * shifts their paths, so their registrations stay put: they are not torn
 * down, re-observed or measured again. New nodes are measured together in
 * one batch after the update that rendered them.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { flushSync } from 'react-dom';
import { Session } from '@svedit/core';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import SveditContextProbe from './testing_components/SveditContextProbe.js';
import SveditTest from './testing_components/SveditTest.js';
import { settle } from './test_utils.js';
import type { Document } from '../lib/types.js';
import { element_at, gap_at } from '@svedit/demo-shared/src/test_dom.js';

const COUNT = 60;

function make_paragraph_session(n: number) {
	const ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < n; i++) {
		const id = `p_${i}`;
		nodes[id] = {
			id,
			type: 'paragraph',
			content: { content: `Paragraph ${i}.`, marks: [], annotations: [] }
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
			system_components: { ...app_config.system_components, overlays: SveditContextProbe }
		}
	);
}

/** Counts rect reads and observer registrations of node elements. */
function watch_node_measurements() {
	const counts = { rects: 0, observes: 0 };
	const is_node = (el: unknown) => el instanceof HTMLElement && el.dataset.type === 'node';
	const real_rect = Element.prototype.getBoundingClientRect;
	Element.prototype.getBoundingClientRect = function (this: Element) {
		if (is_node(this)) counts.rects += 1;
		return real_rect.call(this);
	};
	const real_observe = IntersectionObserver.prototype.observe;
	IntersectionObserver.prototype.observe = function (this: IntersectionObserver, target: Element) {
		if (is_node(target)) counts.observes += 1;
		return real_observe.call(this, target);
	};
	return {
		counts,
		restore() {
			Element.prototype.getBoundingClientRect = real_rect;
			IntersectionObserver.prototype.observe = real_observe;
		}
	};
}

function insert_paragraph_at(
	session: ReturnType<typeof make_paragraph_session>,
	index: number,
	id: string
) {
	const tr = session.tr;
	tr.create({ id, type: 'paragraph', content: { content: 'New', marks: [], annotations: [] } });
	const body = session.get(['page_1', 'body']).nodes;
	tr.set(['page_1', 'body'], {
		nodes: [...body.slice(0, index), id, ...body.slice(index)],
		marks: [],
		annotations: []
	});
	session.apply(tr);
}

describe('Visibility registry', () => {
	let watch: ReturnType<typeof watch_node_measurements> | null = null;

	beforeEach(() => {
		window.scrollTo(0, 0);
	});
	afterEach(() => {
		watch?.restore();
		watch = null;
	});

	it('does not register the shifted nodes again when a node is inserted at the top', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		watch = watch_node_measurements();
		insert_paragraph_at(session, 0, 'p_new');
		await settle();
		const { rects, observes } = watch.counts;
		watch.restore();
		watch = null;

		// Only the new node is registered and measured
		expect(observes, 'observer registrations').toBeLessThanOrEqual(2);
		expect(rects, 'rect reads of nodes').toBeLessThanOrEqual(2);
		// The new node and its shifted neighbours are near
		const first = element_at(container, 'page_1__body__0', 'node');
		expect(first?.getAttribute('data-node-id')).toBe('p_new');
		expect(gap_at(container, 'page_1__body', 1)?.classList.contains('positioned')).toBe(true);
	});

	it('starts a new node near beside a near one, before it is measured', async () => {
		const session = make_paragraph_session(COUNT);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		flushSync(() => insert_paragraph_at(session, 1, 'p_new'));
		// No microtask has run yet, so the new node is not measured: the gaps
		// around it have their boxes from the near node beside it
		expect(gap_at(container, 'page_1__body', 1)?.classList.contains('positioned')).toBe(true);
		expect(gap_at(container, 'page_1__body', 2)?.classList.contains('positioned')).toBe(true);
		await settle();
		expect(gap_at(container, 'page_1__body', 2)?.classList.contains('positioned')).toBe(true);
	});

	it('measures new nodes in one batch after the update', async () => {
		const session = make_paragraph_session(COUNT);
		await render(createElement(SveditTest, { session }));
		await settle();

		watch = watch_node_measurements();
		const tr = session.tr;
		const ids = ['p_a', 'p_b', 'p_c'];
		for (const id of ids) {
			tr.create({ id, type: 'paragraph', content: { content: id, marks: [], annotations: [] } });
		}
		const body = session.get(['page_1', 'body']).nodes;
		tr.set(['page_1', 'body'], {
			nodes: [...body.slice(0, 1), ...ids, ...body.slice(1)],
			marks: [],
			annotations: []
		});
		session.apply(tr);
		await settle();
		const { rects, observes } = watch.counts;
		watch.restore();
		watch = null;

		expect(observes, 'observer registrations').toBeLessThanOrEqual(2 * ids.length);
		expect(rects, 'rect reads of nodes').toBeLessThanOrEqual(ids.length);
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
			const session = make_paragraph_session(3);
			const { unmount } = await render(createElement(SveditTest, { session }));
			await settle();
			const registry = (globalThis as any).__svedit_ctx_for_test.visibility_registry;
			expect(listeners.size, 'while mounted').toBeGreaterThan(0);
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
