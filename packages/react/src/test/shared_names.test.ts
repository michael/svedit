import { describe, it, expect, vi } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import { settle, make_session } from './test_utils.js';
import { two_stories_nodes } from '@svedit/demo-shared/src/test_docs.js';
import { gap_offset_of, markers_of } from '@svedit/demo-shared/src/test_dom.js';
import type { Document, SveditContext } from '../lib/types.js';

async function mount(nodes: Document['nodes']) {
	const session = make_session(nodes);
	const { container, rerender } = await render(createElement(SveditTest, { session }));
	await settle();
	const swap = (next: Document['nodes']) =>
		rerender(createElement(SveditTest, { session: make_session(next) }));
	return { session, container: container as HTMLElement, swap };
}

/**
 * One name per mounted node, across arrays. A node referenced from two
 * arrays is mounted twice; which copy has the bare id follows reading order,
 * so a change to one array can rename a copy in another, whose own array did
 * not change. Also here: names a node id could collide with, a selection
 * inside a gap marker, and an editor handed another session.
 */

const FIRST = ['page_1', 'body', 0, 'buttons'];
const SECOND = ['page_1', 'body', 1, 'buttons'];
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

function get_context() {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

const copies = (container: HTMLElement, id: string) =>
	[...container.querySelectorAll<HTMLElement>(`[data-type="node"][data-node-id="${id}"]`)].map(
		(el) => el.id
	);

function expect_unique_ids(container: HTMLElement) {
	const ids = [...container.querySelectorAll('.svedit-canvas [id]')].map((el) => el.id);
	expect(new Set(ids).size).toBe(ids.length);
}

describe('A node shared across arrays', () => {
	it('names both copies apart', async () => {
		const { container } = await mount(two_stories_nodes(['btn_0', 'btn_1'], ['btn_0']));
		expect(copies(container, 'btn_0')).toEqual(['btn_0', 'btn_0__1']);
		const context = get_context();
		expect(context.element_at([...FIRST, 0])!.id).toBe('btn_0');
		expect(context.element_at([...SECOND, 0])!.id).toBe('btn_0__1');
		expect(context.path_of(container.querySelector('#btn_0__1'))).toEqual([...SECOND, 0]);
		expect_unique_ids(container);
	});

	it('renames the remaining copy when the first reference is removed', async () => {
		const { session, container } = await mount(two_stories_nodes(['btn_0', 'btn_1'], ['btn_0']));
		const tr = session.tr;
		tr.set(FIRST, array(['btn_1']));
		session.apply(tr);
		await settle();
		expect(copies(container, 'btn_0')).toEqual(['btn_0']);
		const remaining = get_context().element_at([...SECOND, 0]);
		expect(remaining?.id).toBe('btn_0');
		expect(get_context().element_at([...SECOND, 0, 'content'])).not.toBeNull();
		expect_unique_ids(container);
	});

	it('renames a copy when an earlier array starts to reference its node', async () => {
		const { session, container } = await mount(two_stories_nodes(['btn_1'], ['btn_0']));
		expect(copies(container, 'btn_0')).toEqual(['btn_0']);
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		try {
			const tr = session.tr;
			tr.set(FIRST, array(['btn_1', 'btn_0']));
			session.apply(tr);
			await settle();
			expect(copies(container, 'btn_0')).toEqual(['btn_0', 'btn_0__1']);
			const context = get_context();
			expect(context.element_at([...FIRST, 1])!.id).toBe('btn_0');
			expect(context.element_at([...SECOND, 0])!.id).toBe('btn_0__1');
			expect_unique_ids(container);
			expect(warn).not.toHaveBeenCalled();
		} finally {
			warn.mockRestore();
		}
	});
});

describe('Names a node id could equal', () => {
	it('draws every marker of an array that holds a node with the id `end`', async () => {
		const { session, container } = await mount(two_stories_nodes(['btn_0', 'end'], ['btn_1']));
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		session.selection = { type: 'node', path: FIRST, anchor_offset: 1, focus_offset: 1 };
		await settle();
		const markers = markers_of(container, FIRST);
		expect(markers.map((marker) => gap_offset_of(marker))).toEqual([0, 1, 2]);
		const names = markers.map((marker) => getComputedStyle(marker).getPropertyValue('anchor-name'));
		expect(new Set(names).size).toBe(names.length);
	});
});

describe('A selection inside a gap marker', () => {
	it('reads as the caret in that gap', async () => {
		const { session, container } = await mount(two_stories_nodes(['btn_0', 'btn_1'], ['btn_2']));
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		const caret = { type: 'node', path: FIRST, anchor_offset: 1, focus_offset: 1 } as const;
		session.selection = caret;
		await settle();
		const inside = container.querySelector('.gap-marker.active .gap-marker-anchor')!;
		expect(inside).not.toBeNull();
		window.getSelection()!.setBaseAndExtent(inside, 0, inside, 0);
		document.dispatchEvent(new Event('selectionchange'));
		await settle();
		expect(session.selection).toEqual(caret);
	});
});

describe('An editor handed another session', () => {
	it('looks elements up in the new document', async () => {
		const { container, swap } = await mount(two_stories_nodes(['btn_0'], ['btn_1']));
		await swap(two_stories_nodes(['btn_1', 'btn_2'], ['btn_2', 'btn_0']));
		await settle();
		const context = get_context();
		expect(copies(container, 'btn_2')).toEqual(['btn_2', 'btn_2__1']);
		expect(context.element_at([...FIRST, 1])!.id).toBe('btn_2');
		expect(context.element_at([...SECOND, 0])!.id).toBe('btn_2__1');
		expect(context.element_at([...SECOND, 1])!.id).toBe('btn_0');
		expect(context.path_of(container.querySelector('#btn_0'))).toEqual([...SECOND, 1]);
	});
});
