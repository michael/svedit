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
import { render } from 'vitest-browser-svelte';
import SveditTest from './testing_components/SveditTest.svelte';
import LabNestingTest from './testing_components/LabNestingTest.svelte';
import {
	activate,
	arr,
	expect_rendering_matches,
	make_mixed_session,
	settle,
	t
} from './test_utils.js';
import { element_at, gap_at, path_str_of } from '@svedit/demo-shared/src/test_dom.js';
import Session from '../lib/Session.svelte.js';
import { fill_document_defaults } from '../lib/index.js';
import { playground_config } from '../routes/playground/playground_config.js';
import { playground_schema } from '../routes/playground/playground_schema.js';
import { check } from './exercise.js';
import type { Document, DocumentNode, DocumentPath, NodeId } from '../lib/types.js';

const BODY: DocumentPath = ['page_1', 'body'];

/** A body that shows the story `s_2` (with two buttons) twice, with paragraphs around it. */
async function mount(nodes: NodeId[] = ['p_0', 's_2', 'p_1', 's_2']) {
	const session = make_mixed_session(6);
	const tr = session.tr;
	tr.set(BODY, { nodes, marks: [], annotations: [] });
	session.apply(tr);
	const { container } = await render(SveditTest, { session });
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
		const { session, container } = await mount();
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
		expect_rendering_matches(container, session);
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
		expect_rendering_matches(container, session);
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
		expect_rendering_matches(container, session);

		tr = session.tr;
		tr.set(BODY, { nodes: ['p_0', 's_2', 'p_1'], marks: [], annotations: [] });
		session.apply(tr);
		await settle();
		expect(copies(container).map((el) => el.id)).toEqual(['s_2']);
		expect_rendering_matches(container, session);
		const ids = [...container.querySelectorAll('.svedit-canvas [id]')].map((el) => el.id);
		expect(new Set(ids).size).toBe(ids.length);
	});
});

function session_of(doc: Document) {
	return new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: false
	});
}

/** A page that shows one table twice, one copy after the other. */
function make_table_session() {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const rows = [0, 1].map((r) =>
		add({
			id: `row_${r}`,
			type: 'row',
			cells: arr(
				[0, 1].map((c) =>
					add({ id: `cell_${r}_${c}`, type: 'table_cell', content: t(`${r}.${c}`) })
				)
			)
		})
	);
	add({ id: 'table_1', type: 'table', rows: arr(rows) });
	add({ id: 'p_1', type: 'paragraph', content: t('Before.') });
	add({ id: 'p_2', type: 'paragraph', content: t('After.') });
	add({ id: 'page_1', type: 'playground', body: arr(['p_1', 'table_1', 'table_1', 'p_2']) });
	return session_of({ document_id: 'page_1', nodes });
}

function table_copies(container: HTMLElement) {
	const tables = [...container.querySelectorAll<HTMLElement>('[data-node-id="table_1"]')];
	expect(tables.length).toBe(2);
	return tables;
}

/** How far the seam between a table's two rows is from the middle of the gap between them. */
function seam_offset(table: HTMLElement) {
	const rows = table.querySelector<HTMLElement>('[data-type="node_array"]')!;
	const [row_0, row_1] = [...rows.children].filter(
		(el) => (el as HTMLElement).dataset.type === 'node'
	);
	const seam = row_1.previousElementSibling!.querySelector('.svedit-selectable')!;
	const s = seam.getBoundingClientRect();
	const gap_middle = (row_0.getBoundingClientRect().bottom + row_1.getBoundingClientRect().top) / 2;
	return { seam_y: s.top + s.height / 2, gap_middle };
}

describe('a table mounted twice', () => {
	it('names the two copies and everything below them apart', async () => {
		const session = make_table_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const [first, second] = table_copies(container);
		expect(first.id).toBe('table_1');
		expect(second.id).toBe('table_1__1');
		const rows = (table: HTMLElement) =>
			table.querySelector<HTMLElement>('[data-type="node_array"]')!;
		expect(rows(first).dataset.arrayId).toBe('table_1__rows');
		expect(rows(second).dataset.arrayId).toBe('table_1__1__rows');
		expect(second.querySelector('#row_0__1')).not.toBeNull();
		expect(second.querySelector('#cell_0_0__1')).not.toBeNull();
		expect(first.querySelector('#row_0__1')).toBeNull();
		// Every element id in the document is unique
		const ids = [...container.querySelectorAll('[id]')].map((el) => el.id);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('draws each copy’s row seam on that copy', async () => {
		const session = make_table_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		// Each copy's rows array is measured while it is the active one
		const measured: { seam_y: number; gap_middle: number }[] = [];
		for (const [i, table] of table_copies(container).entries()) {
			await activate(session, ['page_1', 'body', i + 1, 'rows']);
			measured.push(seam_offset(table));
		}
		const [first, second] = measured;
		expect(first.gap_middle, 'the copies are apart').toBeLessThan(second.gap_middle - 20);
		expect(Math.abs(first.seam_y - first.gap_middle)).toBeLessThanOrEqual(1);
		expect(Math.abs(second.seam_y - second.gap_middle)).toBeLessThanOrEqual(1);
	});

	it('renders a node caret set in the first copy in the first copy', async () => {
		const session = make_table_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const [first, second] = table_copies(container);
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		await settle();
		session.selection = {
			type: 'node',
			path: ['page_1', 'body', 1, 'rows', 0, 'cells'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await settle();
		const anchor = window.getSelection()?.anchorNode ?? null;
		expect(anchor, 'the caret was rendered').not.toBeNull();
		expect(first.contains(anchor)).toBe(true);
		expect(second.contains(anchor)).toBe(false);
	});

	it('focuses exactly one cell for a text caret in the second copy', async () => {
		const session = make_table_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const [first, second] = table_copies(container);
		container.querySelector<HTMLElement>('.svedit-canvas')!.focus();
		await settle();
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 2, 'rows', 0, 'cells', 0, 'content'],
			anchor_offset: 1,
			focus_offset: 1
		};
		await settle();
		const focused = [...container.querySelectorAll<HTMLElement>('[data-type="text"].focused')];
		expect(focused.length).toBe(1);
		expect(second.contains(focused[0])).toBe(true);
		expect(first.contains(focused[0])).toBe(false);
		const anchor = window.getSelection()?.anchorNode ?? null;
		expect(second.contains(anchor)).toBe(true);
	});

	it('keeps the survivor in place when one copy is removed', async () => {
		const session = make_table_session();
		const { container } = await render(LabNestingTest, { session });
		await settle();
		const tr = session.tr;
		tr.set(['page_1', 'body'], arr(['p_1', 'table_1', 'p_2']));
		session.apply(tr);
		await settle();
		const tables = [...container.querySelectorAll<HTMLElement>('[data-node-id="table_1"]')];
		expect(tables.length).toBe(1);
		const [table] = tables;
		expect(table.id).toBe('table_1');
		expect(element_at(container, ['page_1', 'body', 1], 'node')).toBe(table);
		expect(
			element_at(container, ['page_1', 'body', 1, 'rows', 1, 'cells', 0, 'content'], 'text')
		).toBe(table.querySelectorAll('[data-type="text"]')[2]);
		await activate(session, ['page_1', 'body', 1, 'rows']);
		const { seam_y, gap_middle } = seam_offset(table);
		expect(Math.abs(seam_y - gap_middle)).toBeLessThanOrEqual(1);
	});
});

/** A small deterministic generator, so a failing seed can be replayed. */
function mulberry32(seed: number) {
	return () => {
		seed = (seed + 0x6d2b79f5) | 0;
		let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
		x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
		return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
	};
}

/**
 * A random document over paragraphs, tables, accordions and sections that
 * shares nodes at every level: body items repeat, sections hold earlier
 * sections and shared paragraphs, accordion answers share paragraphs.
 */
function random_document(seed: number): Document {
	const random = mulberry32(seed);
	const pick = <T>(list: T[]) => list[Math.floor(random() * list.length)];
	const count = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const paragraphs = Array.from({ length: 6 }, (_, i) =>
		add({ id: `p_${i}`, type: 'paragraph', content: t(`Paragraph ${i}`) })
	);
	const tables = Array.from({ length: 2 }, (_, ti) =>
		add({
			id: `table_${ti}`,
			type: 'table',
			rows: arr(
				Array.from({ length: count(1, 2) }, (_, r) =>
					add({
						id: `t${ti}_row_${r}`,
						type: 'row',
						cells: arr(
							Array.from({ length: 2 }, (_, c) =>
								add({ id: `t${ti}_cell_${r}_${c}`, type: 'table_cell', content: t(`${r}.${c}`) })
							)
						)
					})
				)
			)
		})
	);
	const accordions = Array.from({ length: 2 }, (_, ai) =>
		add({
			id: `accordion_${ai}`,
			type: 'accordion',
			items: arr(
				Array.from({ length: count(1, 2) }, (_, i) =>
					add({
						id: `a${ai}_item_${i}`,
						type: 'accordion_item',
						question: t(`Question ${ai}.${i}`),
						answer: arr(Array.from({ length: count(1, 3) }, () => pick(paragraphs)))
					})
				)
			)
		})
	);
	// A section holds paragraphs and earlier sections only, so there is no cycle
	const sections: string[] = [];
	for (let si = 0; si < 3; si++) {
		const children = Array.from({ length: count(1, 3) }, () =>
			sections.length > 0 && random() < 0.4 ? pick(sections) : pick(paragraphs)
		);
		sections.push(add({ id: `section_${si}`, type: 'section', children: arr(children) }));
	}
	const pool = [...paragraphs, ...tables, ...accordions, ...sections];
	const body = Array.from({ length: count(6, 10) }, () => pick(pool));
	// At least one repeat at the top level
	body.push(body[0]);
	add({ id: 'page_1', type: 'playground', body: arr(body) });
	return { document_id: 'page_1', nodes };
}

describe('the helpers name every mount as the view does', () => {
	for (const seed of [1, 2, 3, 4, 5]) {
		it(`seed ${seed}`, async () => {
			const session = session_of(random_document(seed));
			expect(session.shares_nodes).toBe(true);
			const { container } = await render(LabNestingTest, { session });
			await settle();
			const nodes = [
				...container.querySelectorAll<HTMLElement>(
					'[data-type="node"]:not(.empty-node-placeholder)'
				)
			];
			expect(nodes.length).toBeGreaterThan(10);
			expect(nodes.filter((el) => el.id.includes('__')).length, 'copies').toBeGreaterThan(0);
			// The helper's name for every path is the key the view used, the
			// index finds each element by it, and every id is unique
			check(container, session, `seed ${seed}`);
		});
	}
});
