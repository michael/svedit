/**
 * Coverage for the item keys of a node array: the nodes' names, computed in
 * one pass over the ids.
 *
 * Keys decide which React elements survive an edit. They must be the names
 * `node_key_of` gives (gap keys, anchor names, the DOM index and the
 * visibility registry use them) and must not cost a pass over the earlier
 * items per item.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { Session } from '@svedit/core';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import { app_config } from '../routes/demo_config.js';
import { item_keys } from '../lib/NodeArrayProperty.js';
import SveditTest from './testing_components/SveditTest.js';
import SveditContextProbe from './testing_components/SveditContextProbe.js';
import { settle, tick } from './test_utils.js';
import type { Document, DocumentPath, NameSource, NodeId } from '../lib/types.js';
import { element_at, gap_offset_of, path_str_of } from '@svedit/demo-shared/src/test_dom.js';

const BODY: DocumentPath = ['page_1', 'body'];
const text = (content: string) => ({ content, marks: [], annotations: [] });

/** Build a session whose page body holds `n` paragraphs `p_0` … `p_n-1`. */
function make_paragraph_session(n: number) {
	const ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < n; i++) {
		const id = `p_${i}`;
		nodes[id] = { id, type: 'paragraph', content: text(`Paragraph ${i}`) };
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

/** The node elements of the body, in DOM order. */
function body_nodes(container: Element): HTMLElement[] {
	return [
		...element_at(container, BODY, 'node_array')!.querySelectorAll<HTMLElement>(
			':scope > [data-type="node"]'
		)
	];
}

/** A name source whose copy numbers are the ordinals, as when every mount is in one array. */
function make_source(shares_nodes: boolean): NameSource {
	return {
		get: () => undefined,
		shares_nodes,
		copy_number: (_holder_name, _property, _id, ordinal) => ordinal
	};
}

describe('item_keys', () => {
	it('keys items by their ids while nothing is shared', () => {
		const ids = ['a', 'b', 'c'];
		expect(item_keys(make_source(false), 'page_1', 'body', ids)).toBe(ids);
		expect(item_keys(make_source(false), 'page_1', 'body', [])).toEqual([]);
	});

	it('keys the copies of a shared node by id and copy number', () => {
		expect(item_keys(make_source(true), 'page_1', 'body', ['a', 'b', 'a', 'c', 'a', 'b'])).toEqual([
			'a',
			'b',
			'a__1',
			'c',
			'a__2',
			'b__1'
		]);
		expect(item_keys(make_source(true), 'page_1', 'body', [])).toEqual([]);
	});

	it('asks for the copy number by owner, property, id and ordinal', () => {
		const asked: unknown[][] = [];
		const source: NameSource = {
			get: () => undefined,
			shares_nodes: true,
			copy_number: (...args) => {
				asked.push(args);
				return 0;
			}
		};
		expect(item_keys(source, 'story_1__1', 'buttons', ['a', 'a'])).toEqual(['a', 'a']);
		expect(asked).toEqual([
			['story_1__1', 'buttons', 'a', 0],
			['story_1__1', 'buttons', 'a', 1]
		]);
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
		const keys = item_keys(make_source(true), 'page_1', 'body', counted);
		expect(keys.length).toBe(n);
		expect(keys[n - 1]).toBe(`n_99__${n / 100 - 1}`);
		expect(reads).toBeLessThanOrEqual(n);
	});
});

describe('NodeArrayProperty keyed items', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('keeps node elements when a node is inserted before them', async () => {
		const session = make_paragraph_session(3);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		const before = body_nodes(container);
		expect(before.map((el) => el.dataset.nodeId)).toEqual(['p_0', 'p_1', 'p_2']);

		const tr = session.tr;
		tr.create({ id: 'p_new', type: 'paragraph', content: text('New') });
		tr.set(BODY, { nodes: ['p_new', 'p_0', 'p_1', 'p_2'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();

		const after = body_nodes(container);
		expect(after.map((el) => el.dataset.nodeId)).toEqual(['p_new', 'p_0', 'p_1', 'p_2']);
		// The existing nodes keep their elements and follow their new index
		expect(after.slice(1)).toEqual(before);
		expect(after.map((el) => path_str_of(el))).toEqual([
			'page_1__body__0',
			'page_1__body__1',
			'page_1__body__2',
			'page_1__body__3'
		]);
	});

	it('renders a node referenced twice in one array at both positions', async () => {
		const session = make_paragraph_session(3);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		const tr = session.tr;
		tr.set(BODY, { nodes: ['p_0', 'p_2', 'p_1', 'p_2', 'p_0'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(body_nodes(container).map((el) => [el.dataset.nodeId, path_str_of(el)])).toEqual([
			['p_0', 'page_1__body__0'],
			['p_2', 'page_1__body__1'],
			['p_1', 'page_1__body__2'],
			['p_2', 'page_1__body__3'],
			['p_0', 'page_1__body__4']
		]);

		// Both occurrences show an edit of the node
		session.selection = {
			type: 'text',
			path: [...BODY, 4, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		session.apply(session.tr.insert_text('Edited '));
		await tick();
		expect(
			[...container.querySelectorAll('[data-node-id="p_0"] [data-type="text"]')].map(
				(el) => el.textContent
			)
		).toEqual(['Edited Paragraph 0', 'Edited Paragraph 0']);

		// Removing the first occurrence leaves the second one rendered
		session.selection = null;
		const remove = session.tr;
		remove.set(BODY, { nodes: ['p_2', 'p_1', 'p_2', 'p_0'], marks: [], annotations: [] });
		session.apply(remove);
		await settle();
		expect(body_nodes(container).map((el) => [el.dataset.nodeId, path_str_of(el)])).toEqual([
			['p_2', 'page_1__body__0'],
			['p_1', 'page_1__body__1'],
			['p_2', 'page_1__body__2'],
			['p_0', 'page_1__body__3']
		]);
		// One gap before each node and one after the last, at matching offsets
		const gaps = [
			...element_at(container, BODY, 'node_array')!.querySelectorAll<HTMLElement>(
				':scope > .node-gap'
			)
		];
		expect(gaps.map((gap) => gap_offset_of(gap))).toEqual([0, 1, 2, 3, 4]);
	});
});
