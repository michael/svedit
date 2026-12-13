/**
 * Node selection-state attributes:
 *
 * - `data-holds-selection` on every node the selection lies inside, at any
 *   depth, including property selections and node selections in an inner
 *   node array.
 * - `data-caret-after` on the node right before a node caret,
 *   `data-caret-before` on the node right after it.
 * - Written only on the nodes whose state flips.
 */

import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import { caret_side, deserialize_path, selection_holds } from '@svedit/core';
import type { Selection } from '@svedit/core';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_story_session } from './test_utils.js';
import { element_at, path_str_of } from '@svedit/demo-shared/src/test_dom.js';

type TestSession = ReturnType<typeof make_story_session>;

const STATE_ATTRIBUTES = ['data-holds-selection', 'data-caret-before', 'data-caret-after'];
const BUTTONS = ['page_1', 'body', 0, 'buttons'];
const button_text = (index: number, offset = 0): Selection => ({
	type: 'text',
	path: [...BUTTONS, index, 'content'],
	anchor_offset: offset,
	focus_offset: offset
});
const node_caret = (path: Selection['path'], offset: number): Selection => ({
	type: 'node',
	path,
	anchor_offset: offset,
	focus_offset: offset
});

async function mount(n_buttons = 3) {
	const session = make_story_session(n_buttons);
	const { container } = await render(createElement(SveditTest, { session }));
	await settle();
	return { session, container: container as HTMLElement };
}

const node_el = (container: HTMLElement, path_str: string) =>
	element_at(container, `${path_str}`, 'node')!;

/** The state attributes of every rendered node, against the core helpers. */
function expect_state_matches(container: HTMLElement, session: TestSession) {
	const nodes = [...container.querySelectorAll<HTMLElement>('[data-type="node"]')];
	expect(nodes.length).toBeGreaterThan(0);
	for (const el of nodes) {
		const path = deserialize_path(path_str_of(el)!);
		const side = caret_side(session.selection, path);
		expect({
			path: path_str_of(el),
			holds: el.hasAttribute('data-holds-selection'),
			before: el.hasAttribute('data-caret-before'),
			after: el.hasAttribute('data-caret-after')
		}).toEqual({
			path: path_str_of(el),
			holds: selection_holds(session.selection, path),
			before: side === 'before',
			after: side === 'after'
		});
	}
}

/** The paths of the nodes whose state attributes were written. */
function watch_writes(container: HTMLElement) {
	let records: MutationRecord[] = [];
	const observer = new MutationObserver((delivered) => records.push(...delivered));
	observer.observe(container, {
		subtree: true,
		attributes: true,
		attributeFilter: STATE_ATTRIBUTES
	});
	return () => {
		const taken = [...records, ...observer.takeRecords()];
		records = [];
		return [...new Set(taken.map((record) => path_str_of(record.target as HTMLElement)))]
			.filter(Boolean)
			.sort();
	};
}

describe('node selection-state attributes', () => {
	it('marks every node holding a text selection, at any depth', async () => {
		const { session, container } = await mount();
		session.selection = button_text(1, 2);
		await settle();
		// The root node is outside any node array
		expect(node_el(container, 'page_1').hasAttribute('data-holds-selection')).toBe(true);
		expect(node_el(container, 'page_1__body__0').hasAttribute('data-holds-selection')).toBe(true);
		expect(
			node_el(container, 'page_1__body__0__buttons__1').hasAttribute('data-holds-selection')
		).toBe(true);
		expect(
			node_el(container, 'page_1__body__0__buttons__0').hasAttribute('data-holds-selection')
		).toBe(false);
		expect_state_matches(container, session);
	});

	it('a property selection and a node caret in an inner array hold their node too', async () => {
		const { session, container } = await mount();
		session.selection = { type: 'property', path: ['page_1', 'body', 0, 'image'] };
		await settle();
		expect(node_el(container, 'page_1__body__0').hasAttribute('data-holds-selection')).toBe(true);
		expect_state_matches(container, session);

		session.selection = node_caret(BUTTONS, 1);
		await settle();
		expect(node_el(container, 'page_1__body__0').hasAttribute('data-holds-selection')).toBe(true);
		expect_state_matches(container, session);
	});

	it('mark the nodes on either side of a node caret, and only those', async () => {
		const { session, container } = await mount();
		const attributes = (index: number) => {
			const el = node_el(container, `page_1__body__0__buttons__${index}`);
			return STATE_ATTRIBUTES.filter((name) => el.hasAttribute(name));
		};
		session.selection = node_caret(BUTTONS, 1);
		await settle();
		expect([0, 1, 2].map(attributes)).toEqual([['data-caret-after'], ['data-caret-before'], []]);

		session.selection = node_caret(BUTTONS, 0);
		await settle();
		expect([0, 1, 2].map(attributes)).toEqual([['data-caret-before'], [], []]);

		session.selection = node_caret(BUTTONS, 3);
		await settle();
		expect([0, 1, 2].map(attributes)).toEqual([[], [], ['data-caret-after']]);

		// An expanded node selection has no caret sides
		session.selection = { type: 'node', path: BUTTONS, anchor_offset: 1, focus_offset: 2 };
		await settle();
		expect([0, 1, 2].map(attributes)).toEqual([[], [], []]);
		expect_state_matches(container, session);

		session.selection = null;
		await settle();
		expect(container.querySelectorAll('[data-holds-selection]')).toHaveLength(0);
		expect_state_matches(container, session);
	});

	it('follow the caret when the array changes in the same flush', async () => {
		const { session, container } = await mount();
		session.selection = node_caret(BUTTONS, 1);
		await settle();

		const tr = session.tr;
		tr.create({
			id: 'btn_new',
			type: 'button',
			content: { content: 'New', marks: [], annotations: [] },
			href: '#'
		});
		tr.insert_nodes(['btn_new']);
		session.apply(tr);
		await settle();
		expect(session.get(BUTTONS).nodes).toContain('btn_new');
		expect_state_matches(container, session);

		session.undo();
		await settle();
		expect_state_matches(container, session);

		session.redo();
		await settle();
		expect_state_matches(container, session);

		const delete_tr = session.tr;
		delete_tr.set_selection({ type: 'node', path: BUTTONS, anchor_offset: 0, focus_offset: 1 });
		delete_tr.delete_selection();
		session.apply(delete_tr);
		await settle();
		expect_state_matches(container, session);
	});

	it('writes the attributes only on the nodes whose state flips', async () => {
		const { session, container } = await mount();
		session.selection = button_text(0, 0);
		await settle();
		const writes = watch_writes(container);

		// The caret moves within the same text: nothing flips
		session.selection = button_text(0, 2);
		await settle();
		expect(writes()).toEqual([]);

		// Into the next button: only the two buttons flip, the story still holds it
		session.selection = button_text(1, 0);
		await settle();
		expect(writes()).toEqual(['page_1__body__0__buttons__0', 'page_1__body__0__buttons__1']);

		// To a node caret between them: the same two flip
		session.selection = node_caret(BUTTONS, 1);
		await settle();
		expect(writes()).toEqual(['page_1__body__0__buttons__0', 'page_1__body__0__buttons__1']);

		// One step on: the caret's sides move along
		session.selection = node_caret(BUTTONS, 2);
		await settle();
		expect(writes()).toEqual([
			'page_1__body__0__buttons__0',
			'page_1__body__0__buttons__1',
			'page_1__body__0__buttons__2'
		]);
		expect_state_matches(container, session);
	});
});
