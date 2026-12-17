/**
 * One name per mounted node, in the view (the model half is in core's
 * node_names.test.ts).
 *
 * A document may reference a node more than once, and every reference
 * renders. Each copy and everything below it is named apart: the id for the
 * first copy in reading order, `<id>__<k>` for the copy with k earlier
 * copies. These pin that each copy keeps its own elements, anchors and
 * selection, and that the names follow when a node becomes shared or stops
 * being shared.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_session } from './test_utils.js';
import { element_at, gap_at, path_str_of } from '@svedit/demo-shared/src/test_dom.js';
import type { Document, DocumentPath, NodeId } from '../lib/types.js';

const BODY: DocumentPath = ['page_1', 'body'];
const text = (content: string) => ({ content, marks: [], annotations: [] });

/** A body that shows the story `s_2` (with two buttons) twice, with paragraphs around it. */
async function mount(body: NodeId[] = ['p_0', 's_2', 'p_1', 's_2']) {
	const nodes: Document['nodes'] = {};
	for (const id of ['p_0', 'p_1']) nodes[id] = { id, type: 'paragraph', content: text(id) };
	for (const id of ['b_2_0', 'b_2_1']) {
		nodes[id] = { id, type: 'button', content: text(id), href: '#' };
	}
	nodes.s_2 = {
		id: 's_2',
		type: 'story',
		layout: 'image-left',
		image: '',
		title: text('Story 2'),
		description: text('Description 2'),
		buttons: { nodes: ['b_2_0', 'b_2_1'], marks: [], annotations: [] }
	};
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: body, marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	const session = make_session(nodes);
	const { container } = await render(createElement(SveditTest, { session }));
	await settle();
	return { session, container: container as HTMLElement };
}

function copies(container: HTMLElement) {
	return [...container.querySelectorAll<HTMLElement>('[data-type="node"][data-node-id="s_2"]')];
}

describe('A node mounted twice', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('names the two copies and everything below them apart', async () => {
		const { container } = await mount();
		const [first, second] = copies(container);
		expect(first.id).toBe('s_2');
		expect(second.id).toBe('s_2__1');
		const buttons = (story: HTMLElement) =>
			story.querySelector<HTMLElement>('[data-type="node_array"]')!;
		expect(buttons(first).dataset.arrayId).toBe('s_2__buttons');
		expect(buttons(second).dataset.arrayId).toBe('s_2__1__buttons');
		expect(first.querySelector('[data-type="node"]')!.id).toBe('b_2_0');
		expect(second.querySelector('[data-type="node"]')!.id).toBe('b_2_0__1');
		// Every element id in the editor is unique
		const ids = [...container.querySelectorAll('.svedit-canvas [id]')].map((el) => el.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('maps each copy to its own path, and each path to its own copy', async () => {
		const { container } = await mount();
		const [first, second] = copies(container);
		expect(path_str_of(first)).toBe('page_1__body__1');
		expect(path_str_of(second)).toBe('page_1__body__3');
		expect(element_at(container, [...BODY, 1], 'node')).toBe(first);
		expect(element_at(container, [...BODY, 3], 'node')).toBe(second);
		expect(first.contains(element_at(container, [...BODY, 1, 'buttons', 1], 'node'))).toBe(true);
		expect(second.contains(element_at(container, [...BODY, 3, 'buttons', 1], 'node'))).toBe(true);
		expect(first.contains(element_at(container, [...BODY, 1, 'title'], 'text'))).toBe(true);
		expect(second.contains(element_at(container, [...BODY, 3, 'title'], 'text'))).toBe(true);
		expect(second.contains(gap_at(container, [...BODY, 3, 'buttons'], 1))).toBe(true);
	});

	it('renders a node caret set in one copy in that copy', async () => {
		const { session, container } = await mount();
		const [first, second] = copies(container);
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		await settle();
		for (const [index, own, other] of [
			[1, first, second],
			[3, second, first]
		] as const) {
			session.selection = {
				type: 'node',
				path: [...BODY, index, 'buttons'],
				anchor_offset: 1,
				focus_offset: 1
			};
			await settle();
			const anchor = window.getSelection()?.anchorNode ?? null;
			expect(anchor, 'the caret was rendered').not.toBeNull();
			expect(own.contains(anchor), `copy at ${index} holds the caret`).toBe(true);
			expect(other.contains(anchor)).toBe(false);
			expect(own.hasAttribute('data-holds-selection')).toBe(true);
			expect(other.hasAttribute('data-holds-selection')).toBe(false);
			expect(container.querySelectorAll('.gap-marker.active').length).toBe(1);
			expect(own.querySelector('.gap-marker.active')).not.toBeNull();
		}
	});

	it('focuses one text for a text caret in the second copy', async () => {
		const { session, container } = await mount();
		const [, second] = copies(container);
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		await settle();
		session.selection = {
			type: 'text',
			path: [...BODY, 3, 'title'],
			anchor_offset: 2,
			focus_offset: 2
		};
		await settle();
		const focused = [...container.querySelectorAll('[data-type="text"].focused')];
		expect(focused.length).toBe(1);
		expect(second.contains(focused[0])).toBe(true);
		expect(second.contains(window.getSelection()!.anchorNode)).toBe(true);
	});

	it('shows a text edit in both copies', async () => {
		const { session, container } = await mount();
		session.selection = {
			type: 'text',
			path: [...BODY, 3, 'title'],
			anchor_offset: 0,
			focus_offset: 0
		};
		session.apply(session.tr.insert_text('X'));
		await settle();
		const titles = copies(container).map(
			(story) => story.querySelector('[data-type="text"]')!.textContent
		);
		expect(titles[0]).toBe(titles[1]);
		expect(titles[0]!.startsWith('X')).toBe(true);
	});

	it('renames the copies when a node becomes shared and when it stops being shared', async () => {
		const { session, container } = await mount(['p_0', 's_2', 'p_1']);
		expect(copies(container).map((el) => el.id)).toEqual(['s_2']);

		// A second reference before the first: the new one is the first in
		// reading order and takes the bare id
		let tr = session.tr;
		tr.set(BODY, { nodes: ['s_2', 'p_0', 's_2', 'p_1'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(copies(container).map((el) => el.id)).toEqual(['s_2', 's_2__1']);

		tr = session.tr;
		tr.set(BODY, { nodes: ['p_0', 's_2', 'p_1'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(copies(container).map((el) => el.id)).toEqual(['s_2']);
		const ids = [...container.querySelectorAll('.svedit-canvas [id]')].map((el) => el.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});
