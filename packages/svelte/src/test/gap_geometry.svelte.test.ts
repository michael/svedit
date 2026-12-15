/**
 * Row gap geometry in either direction. A row array's flow box measures
 * the flow's sign once (from its first two nodes, or the writing direction)
 * and the gaps and markers place themselves in flow coordinates, so rtl,
 * row-reverse and wrap-reverse rows need nothing of their own. A node array
 * a consumer positions becomes the chrome's containing block: gaps between
 * nodes keep their place, edge gaps stop at the array's box.
 */
import { describe, it, expect, beforeAll, afterEach, onTestFinished } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { define_document_schema } from '@svedit/core';
import Session from '../lib/Session.svelte.js';
import Svedit from '../lib/Svedit.svelte';
import ExtentTable from './testing_components/ExtentTable.svelte';
import SveditTest from './testing_components/SveditTest.svelte';
import create_test_session from './create_test_session.js';
import {
	activate,
	context,
	settle,
	settle_grid,
	make_story_session,
	make_image_grid_session,
	find_body_array,
	find_buttons_array,
	find_image_grid_array,
	find_first_gap,
	find_last_gap,
	find_mid_gap,
	find_marker,
	find_node,
	find_nodes,
	hit_at_center,
	rect as rounded,
	selectable_of
} from './test_utils.js';
import type { DocumentNode, DocumentSchema, Selection } from '@svedit/core';
import { element_at, gap_at, marker_at } from '@svedit/demo-shared/src/test_dom.js';

// The fixture reuses gap_extent's node component: a body holding one row of
// cells (a row-flow array), each cell a column of texts
const schema: DocumentSchema = define_document_schema({
	xt_document: {
		kind: 'document',
		properties: { body: { type: 'node_array', node_types: ['xt_row'] } }
	},
	xt_row: {
		kind: 'block',
		properties: { cells: { type: 'node_array', node_types: ['xt_cell'] } }
	},
	xt_cell: {
		kind: 'block',
		properties: { content: { type: 'node_array', node_types: ['xt_text'] } }
	},
	xt_text: {
		kind: 'text',
		properties: { content: { type: 'text', allow_newlines: false } }
	}
});

// Layouts per case, on a class of the render container. The cells array is
// a flex row of fixed-size cells; --node-caret-extent (set by the fixture
// for its table) is reset so gaps span their own nodes.
const STYLES = `
.ggr .xt-cells { --node-caret-extent: initial; }
.ggr .xt-cell { flex: none; width: 60px; }
.ggr-wide .xt-cell { width: 300px; }
.ggr-rtl .xt-cells { direction: rtl; }
.ggr-reverse .xt-cells { flex-direction: row-reverse; }
.ggr-wrap .xt-cells { flex-wrap: wrap; width: 240px; }
.ggr-flush .xt-cells { flex-wrap: wrap; gap: 0; width: 180px; }
.ggr-wrap-reverse .xt-cells { flex-wrap: wrap-reverse; width: 240px; }
.ggr-center .xt-cells { justify-content: center; }
.ggr-end .xt-cells { justify-content: flex-end; }
.ggr-deck .xt-cells { gap: 0; }
.ggr-deck .xt-cell ~ .xt-cell { margin-left: -20px; }
.ggr-zero .xt-cell { width: 0; }
.ggr-positioned .xt-cells,
.ggr-positioned .xt-cell-content { position: relative; }
`;

const text = (content: string) => ({ content, marks: [], annotations: [] });
const array = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

const ROW = 'xt_doc__body__0__cells';
const CONTENT = `${ROW}__0__content`;

function make_session(cell_count: number) {
	const nodes: Record<string, DocumentNode> = {};
	const cells: string[] = [];
	for (let c = 0; c < cell_count; c++) {
		// The first cell holds two texts, so its column has a mid gap
		const content: string[] = [];
		for (let t = 0; t < (c === 0 ? 2 : 1); t++) {
			const id = `text_${c}_${t}`;
			nodes[id] = { id, type: 'xt_text', content: text(`${c}.${t}`) };
			content.push(id);
		}
		const id = `cell_${c}`;
		nodes[id] = { id, type: 'xt_cell', content: array(content) };
		cells.push(id);
	}
	nodes.row_1 = { id: 'row_1', type: 'xt_row', cells: array(cells) };
	nodes.xt_doc = { id: 'xt_doc', type: 'xt_document', body: array(['row_1']) };
	const node_components = Object.fromEntries(
		Object.keys(schema).map((type) => [type, ExtentTable])
	);
	return new Session(
		schema,
		{ document_id: 'xt_doc', nodes },
		{
			generate_id: () => crypto.randomUUID(),
			system_components: {},
			node_components,
			inserters: {},
			visibility_culling: false
		}
	);
}

// The session of the latest setup, for a case that moves the selection
let latest_session: ReturnType<typeof make_session>;

async function setup(classes: string[], cell_count = 4, selection: Selection | null = null) {
	const session = make_session(cell_count);
	latest_session = session;
	session.selection = selection;
	const { container } = await render(Svedit, {
		session,
		editable: true,
		path: ['xt_doc']
	});
	container.classList.add('ggr', ...classes.map((name) => `ggr-${name}`));
	await settle({ rafs: 6, ms: 100 });
	return container;
}

type Box = DOMRect;
const rect = (el: Element | null): Box => {
	expect(el).not.toBeNull();
	return el!.getBoundingClientRect();
};

function gap(container: Element, array_path: string, offset: number) {
	return rect(gap_at(container, `${array_path}`, offset)?.querySelector('.svedit-selectable'));
}
function marker(container: Element, array_path: string, offset: number) {
	return rect(marker_at(container, `${array_path}`, offset));
}
function node(container: Element, path: string) {
	return rect(element_at(container, `${path}`, 'node'));
}
function cells(container: Element, count: number) {
	return Array.from({ length: count }, (_, index) => node(container, `${ROW}__${index}`));
}
function both(container: Element, array_path: string, offset: number) {
	return [
		['gap', gap(container, array_path, offset)],
		['marker', marker(container, array_path, offset)]
	] as const;
}

/** Expects two edges to agree within a pixel. */
function expect_edge(actual: number, expected: number, label: string) {
	expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThan(1);
}

/** How far two boxes overlap along the flow, 0 when they share no row. */
function overlap(a: Box, b: Box) {
	const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
	const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
	return height > 1 ? Math.max(0, width) : 0;
}

// A marker's minimum size (--_gm) applies to its content box, inside its
// 2px padding, so where the minimum wins it overshoots its insets by the
// padding, on the containing block's end side (main's behaviour, which
// these tests keep)
const SLACK = { gap: 1, marker: 4.5 };

/**
 * Checks every gap and marker of the row against its nodes. `dir` is the
 * flow's direction on screen, +1 to the right. A box must cover no node,
 * sit beside its nodes on their row along the flow, and span their row.
 */
function expect_row(container: Element, count: number, dir: 1 | -1) {
	const boxes = cells(container, count);
	// Is `b` further along the flow than `a` by at least `-tolerance`?
	const after = (a: number, b: number) => dir * (b - a) >= -1;
	const start = (box: Box) => (dir > 0 ? box.left : box.right);
	const end = (box: Box) => (dir > 0 ? box.right : box.left);
	for (let offset = 0; offset <= count; offset++) {
		for (const [kind, box] of both(container, ROW, offset)) {
			const label = `${kind} ${offset}`;
			const slack = SLACK[kind];
			expect(box.width, `${label} width`).toBeGreaterThanOrEqual(15);
			for (const [index, cell] of boxes.entries()) {
				expect(overlap(box, cell), `${label} covers node ${index}`).toBeLessThan(slack);
			}
			// The row it sits on: its previous node's, or the first node's
			const ref = boxes[Math.max(0, offset - 1)];
			expect_edge(box.top, ref.top, `${label} top`);
			expect(Math.abs(box.bottom - ref.bottom), `${label} bottom`).toBeLessThan(slack);
			if (offset > 0) {
				expect(after(end(ref), start(box)), `${label} after its previous node`).toBe(true);
			}
			const next = boxes[offset];
			if (offset === 0 || (next && Math.abs(next.top - ref.top) < 1)) {
				expect(dir * (start(next) - end(box)) >= -slack, `${label} before its next node`).toBe(
					true
				);
			}
		}
	}
}

/** Adds the layouts once per page: two suites of this file read them. */
function add_styles() {
	if (document.getElementById('ggr-styles')) return;
	const style = document.createElement('style');
	style.id = 'ggr-styles';
	style.textContent = STYLES;
	document.head.append(style);
}

describe('row gap geometry', () => {
	beforeAll(add_styles);
	afterEach(() => {
		window.scrollTo(0, 0);
	});

	it('places the row gaps of a left-to-right row beside their nodes', async () => {
		const container = await setup([]);
		expect_row(container, 4, 1);
	});

	it('places the row gaps of a direction: rtl row beside their nodes', async () => {
		const container = await setup(['rtl']);
		const [first, second] = cells(container, 2);
		expect(second.left, 'the row runs right to left').toBeLessThan(first.left);
		expect_row(container, 4, -1);
	});

	it('places the row gaps of a flex-direction: row-reverse row beside their nodes', async () => {
		const container = await setup(['reverse']);
		const [first, second] = cells(container, 2);
		expect(second.left, 'the row runs right to left').toBeLessThan(first.left);
		expect_row(container, 4, -1);
	});

	for (const [name, classes, dir] of [
		['start-aligned', ['wrap'], 1],
		['centre-aligned', ['wrap', 'center'], 1],
		['end-aligned', ['wrap', 'end'], 1],
		['wrap-reverse', ['wrap-reverse'], 1],
		['right-to-left', ['wrap', 'rtl'], -1]
	] as const) {
		it(`places a ${name} wrapping row's gap at the wrap at the end of the first row`, async () => {
			const container = await setup([...classes], 5);
			const boxes = cells(container, 5);
			expect(Math.abs(boxes[3].top - boxes[2].top), 'node 3 wraps').toBeGreaterThan(10);
			expect(Math.abs(boxes[2].top - boxes[0].top), 'nodes 0 to 2 share a row').toBeLessThan(1);
			expect_row(container, 5, dir);
		});
	}

	// A known limit: without two nodes on one line the flow box reads the
	// writing direction, which flex-direction does not change. A lone node
	// in an ltr row-reverse row therefore gets the gaps of a left-to-right
	// row, mirrored from where the next node will go.
	it('places the gaps of a row-reverse row with one node by the writing direction', async () => {
		const container = await setup(['reverse'], 1);
		expect_row(container, 1, 1);
	});

	it('keeps the gaps of a row whose only node has no width beside it', async () => {
		const container = await setup(['zero'], 1);
		const row = rect(element_at(container, `${ROW}`, 'node_array'));
		const [cell] = cells(container, 1);
		expect(cell.width, 'the node has no width').toBeLessThan(1);
		for (const [kind, box] of both(container, ROW, 0)) {
			expect(box.right, `${kind} 0 ends before the node`).toBeLessThanOrEqual(cell.left + 5);
			expect(box.width, `${kind} 0 width`).toBeLessThan(row.width / 2);
		}
		for (const [kind, box] of both(container, ROW, 1)) {
			expect(box.left, `${kind} 1 starts after the node`).toBeGreaterThanOrEqual(cell.right - 1);
		}
	});

	it('reads a row of overlapping nodes as one row, with the gap on the edge of the node on top', async () => {
		const container = await setup(['deck']);
		const [first, second] = cells(container, 2);
		expect(second.left, 'the nodes overlap').toBeLessThan(first.right - 10);
		// The later node paints over the earlier one, so the seam one sees is
		// its leading edge, not the middle of the overlap
		for (const [kind, box] of both(container, ROW, 1)) {
			expect_edge(box.top, first.top, `${kind} top`);
			expect_edge(
				(box.left + box.right) / 2,
				second.left,
				`${kind} centred on the next node's leading edge`
			);
		}
	});

	it('moves the seam after the last selected node onto its trailing edge, gap and marker alike', async () => {
		const container = await setup(['deck']);
		const centre_of = (offset: number) =>
			both(container, ROW, offset).map(
				([kind, box]) => [kind, (box.left + box.right) / 2] as const
			);
		const [first, second, third] = cells(container, 3);
		expect(second.left, 'the nodes overlap').toBeLessThan(first.right - 10);
		expect(third.left, 'the nodes overlap').toBeLessThan(second.right - 10);
		for (const [kind, centre] of centre_of(2)) expect_edge(centre, third.left, `${kind} 2 at rest`);

		// Cells 0 and 1 selected. Selected nodes share one lift, so the second
		// still paints over the first, and only the seam after the second moves
		latest_session.selection = {
			type: 'node',
			path: ['xt_doc', 'body', 0, 'cells'],
			anchor_offset: 0,
			focus_offset: 2
		};
		await settle();
		for (const [kind, centre] of centre_of(1)) expect_edge(centre, second.left, `${kind} 1`);
		for (const [kind, centre] of centre_of(2)) expect_edge(centre, second.right, `${kind} 2`);

		latest_session.selection = null;
		await settle();
		for (const [kind, centre] of centre_of(2)) expect_edge(centre, third.left, `${kind} 2 again`);
	});

	it('lines the trailing marker up with the wrap markers above it in a zero-gap grid', async () => {
		// Six cells, three to a row and no gap between them: the last cell
		// reaches the array's end
		const container = await setup(['flush'], 6);
		const all = cells(container, 6);
		const row = rect(element_at(container, `${ROW}`, 'node_array'));
		expect_edge(all[1].left, all[0].right, 'the cells touch');
		expect(all[3].top, 'the grid wraps after three cells').toBeGreaterThan(all[2].top + 1);
		expect_edge(all[5].right, row.right, 'the last cell reaches the array end');
		const centre = (box: Box) => (box.left + box.right) / 2;
		const wrap = marker(container, ROW, 3);
		const trailing = marker(container, ROW, 6);
		// Both straddle the end of their row, as the markers between the
		// cells straddle their seams
		expect_edge(centre(wrap), all[2].right, 'wrap marker centre');
		expect_edge(centre(trailing), all[5].right, 'trailing marker centre');
		expect_edge(centre(trailing), centre(wrap), 'trailing marker under the wrap marker');
		expect_edge(trailing.top, all[5].top, 'trailing marker top');
	});

	it('measures the flow once per array in a hidden, never empty box', async () => {
		const container = await setup(['rtl']);
		const row = element_at(container, `${ROW}`, 'node_array')!;
		const flow = row.firstElementChild as HTMLElement;
		expect(flow.classList.contains('svedit-array-flow')).toBe(true);
		expect(flow.getAttribute('contenteditable')).toBe('false');
		expect(flow.childElementCount, 'a child, so it is no caret stop').toBe(1);
		expect(getComputedStyle(flow).visibility).toBe('hidden');
		const array_box = row.getBoundingClientRect();
		const box = flow.getBoundingClientRect();
		const centre = (array_box.left + array_box.right) / 2;
		expect_edge(box.left, centre - 1, 'one pixel along the flow (leftwards) from the centre');
		expect_edge(box.width, 24, 'the reference gap');

		const ltr = await setup([]);
		const ltr_row = element_at(ltr, `${ROW}`, 'node_array')!;
		const ltr_box = ltr_row.firstElementChild!.getBoundingClientRect();
		const ltr_array = ltr_row.getBoundingClientRect();
		expect_edge(ltr_box.left, (ltr_array.left + ltr_array.right) / 2 + 1, 'rightwards');
	});

	describe('in a node array the consumer positions', () => {
		for (const [name, classes, dir] of [
			['left-to-right', ['positioned'], 1],
			['right-to-left', ['positioned', 'rtl'], -1]
		] as const) {
			it(`keeps the gaps between the nodes of a ${name} row in place`, async () => {
				const container = await setup([...classes]);
				const boxes = cells(container, 4);
				for (let offset = 1; offset < 4; offset++) {
					for (const [kind, box] of both(container, ROW, offset)) {
						const [a, b] =
							dir > 0 ? [boxes[offset - 1], boxes[offset]] : [boxes[offset], boxes[offset - 1]];
						expect(box.left, `${kind} ${offset} left`).toBeGreaterThanOrEqual(a.right - 1);
						expect(box.right, `${kind} ${offset} right`).toBeLessThanOrEqual(b.left + 1);
						expect_edge(box.top, a.top, `${kind} ${offset} top`);
					}
				}
			});
		}

		it('keeps the column gaps between nodes, and stops the edge gaps at the array', async () => {
			// A caret in the column, which lies in the body's column: its edge
			// gaps keep to the narrow band of a nested edge
			const container = await setup(['positioned'], 4, {
				type: 'text',
				path: ['xt_doc', 'body', 0, 'cells', 0, 'content', 0, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
			const array_box = rect(element_at(container, `${CONTENT}`, 'node_array'));
			const first = node(container, `${CONTENT}__0`);
			const second = node(container, `${CONTENT}__1`);
			// Column rules hold: the mid gap spans its node and lies between the two
			for (const [kind, box] of both(container, CONTENT, 1)) {
				expect_edge(box.left, first.left, `${kind} left`);
				expect_edge(box.right, first.right, `${kind} right`);
				expect(box.top, `${kind} top`).toBeGreaterThanOrEqual(first.bottom - 9);
				expect(box.bottom, `${kind} bottom`).toBeLessThanOrEqual(second.top + 9);
			}
			// Pinned degradation: the array is the containing block, so the
			// leading gap cannot reach above it and lies over the first node
			expect_edge(first.top, array_box.top, 'the first node is flush with the array');
			const leading = gap(container, CONTENT, 0);
			expect_edge(leading.top, array_box.top, 'leading gap top');
			// By the narrow band of a nested edge (--node-caret-nested-edge-gap):
			// the column is nested in the body's column
			expect_edge(leading.bottom, first.top + 8, 'leading gap reaches into the node');
		});
	});
});

/**
 * Where a marker draws its insertion symbol (NodeGapMarkers, "Column flow:
 * the symbol"; "Symbols stand in one column" in docs/insertion-geometry.md):
 * the centre of the ::after box, as its distance from each end of the marker.
 */
function symbol_of(container: Element, array_path: string, offset: number) {
	const el = marker_at(container, array_path, offset);
	expect(el, `marker ${array_path} ${offset}`).not.toBeNull();
	const box = el!.getBoundingClientRect();
	const style = getComputedStyle(el!, '::after');
	const centre = box.right - parseFloat(style.right) - parseFloat(style.width) / 2;
	return {
		shown: style.display !== 'none',
		from_left: centre - box.left,
		from_right: box.right - centre,
		line: box.width
	};
}

describe('the insertion symbol of a marker', () => {
	beforeAll(add_styles);
	afterEach(() => {
		window.scrollTo(0, 0);
	});

	// Half of --node-caret-symbol-size: the symbol's middle, from the line's start
	const HALF = 2.5;
	const near = (actual: number, expected: number, label: string) =>
		expect(Math.abs(actual - expected), `${label}: ${actual} vs ${expected}`).toBeLessThanOrEqual(
			0.5
		);

	it('stands at the start of a column line, and the dashes begin after it', async () => {
		const container = await setup(['wide'], 1);
		const symbol = symbol_of(container, CONTENT, 1);
		expect(symbol.shown).toBe(true);
		near(symbol.from_left, HALF, 'from the left end');
		const line = getComputedStyle(marker_at(container, CONTENT, 1)!, '::before');
		expect(line.maskImage).toContain('linear-gradient(to right');
	});

	it('is opaque, so a dash of another line behind it does not darken it', async () => {
		const container = await setup(['wide'], 1);
		const el = marker_at(container, CONTENT, 1)!;
		const color = getComputedStyle(el, '::after').backgroundColor;
		expect(color, color).not.toContain('/');
		expect(color, color).not.toMatch(/rgba|transparent/);
		// The line itself stays translucent
		expect(getComputedStyle(el, '::before').backgroundImage).toContain('/ 0.25');
	});

	it('stands at the right end of a right-to-left column line', async () => {
		const container = await setup(['wide'], 1);
		container.dir = 'rtl';
		await settle({ rafs: 6, ms: 100 });
		near(symbol_of(container, CONTENT, 1).from_right, HALF, 'from the right end');
		const line = getComputedStyle(marker_at(container, CONTENT, 1)!, '::before');
		expect(line.maskImage).toContain('linear-gradient(to left');
	});

	it('stands at the start of a short column line too', async () => {
		const container = await setup([]);
		near(symbol_of(container, CONTENT, 1).from_left, HALF, 'from the left end');
	});

	it('stays in the middle of a row line', async () => {
		const container = await setup([]);
		const el = marker_at(container, ROW, 1)!;
		const box = el.getBoundingClientRect();
		const style = getComputedStyle(el, '::after');
		const half = parseFloat(style.width) / 2;
		expect(style.display).not.toBe('none');
		near(parseFloat(style.left) + half, box.width / 2, 'across the line');
		near(parseFloat(style.top) + half, box.height / 2, 'along the line');
	});

	it('stands at the start of the edge lines of a nested column', async () => {
		// A column in a row in the body's column: its edge gaps are nested edges
		const container = await setup(['wide'], 1);
		for (const [name, offset] of [
			['leading', 0],
			['trailing', 2]
		] as const) {
			const symbol = symbol_of(container, CONTENT, offset);
			expect(symbol.shown, name).toBe(true);
			near(symbol.from_left, HALF, `${name}, from the left end`);
		}
	});
});

const HALF_PIXEL = 0.5;

/**
 * Geometry the gap chrome must keep on the demo, by the MUST rules at the top
 * of NodeGap.svelte: gaps never overlap nodes where there is whitespace, sit
 * on the seam where nodes touch, and edge gaps reach outward.
 */
describe('gap geometry', () => {
	describe('body seams (column flow)', () => {
		it('the first gap is clickable, spans the body and sits at its top', async () => {
			// The demo layout's framework switcher is fixed over the top of the
			// page, where the first gap is. It is the demo's chrome, not the
			// editor's, so the hit test runs without it.
			const style = document.createElement('style');
			style.textContent = '.framework-switcher { display: none; }';
			document.head.append(style);
			onTestFinished(() => style.remove());
			const session = create_test_session();
			const { container } = await render(SveditTest, { session });
			await settle();

			const body = find_body_array(container)!;
			const first_gap = find_first_gap(body)!;
			expect(first_gap.classList.contains('positioned')).toBe(true);
			const sel = selectable_of(first_gap)!;
			const s = rounded(sel);
			const b = rounded(body);
			const first_node = rounded(find_node(body, 0));

			// As wide as the body, never a band down one side
			expect(Math.abs(s.left - b.left)).toBeLessThanOrEqual(1);
			expect(Math.abs(s.right - b.right)).toBeLessThanOrEqual(1);
			expect(s.height).toBeGreaterThanOrEqual(16);
			// At the top: in the whitespace above the first node, or on its
			// top edge when the body has none, never further down
			expect(s.top).toBeGreaterThanOrEqual(b.top - 25);
			expect(s.bottom).toBeLessThanOrEqual(first_node.top + 25);
			// Clickable: a box, pointer events, and nothing over it
			expect(getComputedStyle(sel).pointerEvents).toBe('auto');
			const hit = hit_at_center(sel);
			expect(hit === sel || sel.contains(hit)).toBe(true);
		});

		it('a mid gap is a band on the seam between two nodes, never wider than the body', async () => {
			const session = create_test_session();
			const { container } = await render(SveditTest, { session });
			await settle();

			const body = find_body_array(container)!;
			const b = rounded(body);
			const count = session.get(['page_1', 'body']).nodes.length;
			expect(count).toBeGreaterThanOrEqual(3);

			let asserted = 0;
			for (let offset = 1; offset < count; offset++) {
				const gap_el = find_mid_gap(body, offset);
				expect(gap_el, `gap ${offset}`).not.toBeNull();
				// A gap far from the viewport is left unpositioned, and how tall
				// the runner's window is is not ours to choose. The rule is about
				// the gaps that are positioned.
				if (!gap_el.classList.contains('positioned')) continue;
				asserted++;
				const s = rounded(selectable_of(gap_el)!);
				const above = rounded(find_node(body, offset - 1));
				const below = rounded(find_node(body, offset));

				expect(s.left, `gap ${offset} left`).toBeGreaterThanOrEqual(b.left - HALF_PIXEL);
				expect(s.right, `gap ${offset} right`).toBeLessThanOrEqual(b.right + HALF_PIXEL);
				if (below.top - above.bottom < 1) {
					// Touching nodes: the band straddles the seam
					expect(Math.abs(s.cy - above.bottom), `gap ${offset} centre`).toBeLessThanOrEqual(
						HALF_PIXEL
					);
				} else {
					// Whitespace: the band lies inside it, over neither node
					expect(s.top, `gap ${offset} top`).toBeGreaterThanOrEqual(above.bottom - HALF_PIXEL);
					expect(s.bottom, `gap ${offset} bottom`).toBeLessThanOrEqual(below.top + HALF_PIXEL);
				}
			}
			expect(asserted, 'at least one mid gap was on screen').toBeGreaterThan(0);
		});
	});

	describe('a row array inside a node (story buttons)', () => {
		it('edge and mid gaps stand beside the buttons, inside the story, aligned with the buttons', async () => {
			const session = make_story_session(2);
			const { container } = await render(SveditTest, { session });
			await settle();
			await activate(session, ['page_1', 'body', 0, 'buttons']);

			const buttons = find_buttons_array(container)!;
			const story = rounded(buttons.closest('[data-type="node"]')!);
			const array_box = rounded(buttons);
			const first = rounded(find_node(buttons, 0));
			const second = rounded(find_node(buttons, 1));
			// The array's box is taller than its buttons (padding above them),
			// which is what a gap aligned to the array box would give away
			expect(array_box.top).toBeLessThan(first.top - 8);

			const aligned_with_buttons = (s: ReturnType<typeof rounded>, name: string) => {
				expect(Math.abs(s.top - first.top), `${name} top`).toBeLessThanOrEqual(HALF_PIXEL);
				expect(Math.abs(s.height - first.height), `${name} height`).toBeLessThanOrEqual(HALF_PIXEL);
			};

			const before = selectable_of(find_first_gap(buttons))!;
			const s_before = rounded(before);
			aligned_with_buttons(s_before, 'first gap');
			expect(Math.abs(s_before.right - first.left), 'first gap right').toBeLessThanOrEqual(
				HALF_PIXEL
			);
			expect(s_before.left, 'first gap left').toBeGreaterThanOrEqual(story.left - HALF_PIXEL);
			expect(s_before.width, 'first gap width').toBeGreaterThanOrEqual(16);
			const hit = hit_at_center(before);
			expect(hit === before || before.contains(hit), 'first gap clickable').toBe(true);

			const s_mid = rounded(selectable_of(find_mid_gap(buttons, 1))!);
			aligned_with_buttons(s_mid, 'mid gap');
			expect(s_mid.left, 'mid gap left').toBeGreaterThanOrEqual(first.right - 8.5);
			expect(s_mid.right, 'mid gap right').toBeLessThanOrEqual(second.left + 8.5);
			expect(
				Math.abs(s_mid.cx - (first.right + second.left) / 2),
				'mid gap centre'
			).toBeLessThanOrEqual(HALF_PIXEL);

			const s_last = rounded(selectable_of(find_last_gap(buttons))!);
			aligned_with_buttons(s_last, 'last gap');
			expect(Math.abs(s_last.left - second.right), 'last gap left').toBeLessThanOrEqual(HALF_PIXEL);
			expect(s_last.right, 'last gap right').toBeLessThanOrEqual(story.right + HALF_PIXEL);
		});
	});

	describe('wrap flow (image grid)', () => {
		it('the marker of a gap that starts a new row is centred on the previous row’s end', async () => {
			const session = make_image_grid_session(7);
			const { container } = await render(SveditTest, { session });
			await settle_grid();
			await activate(session, ['page_1', 'body', 0, 'image_grid_items']);

			const grid = find_image_grid_array(container)!;
			// The demo grid is responsive and the runner's window width is not
			// ours to choose, so the columns are forced. The marker geometry is
			// still whatever the real CSS computes.
			grid.style.setProperty('--row', '1');
			grid.style.gridTemplateColumns = 'repeat(3, 1fr)';
			await settle_grid();

			const items = find_nodes(grid).map(rounded);
			const wraps = items
				.map((r, i) => i)
				.filter((i) => i > 0 && items[i].top > items[i - 1].top + 1);
			expect(wraps.length, 'the grid wraps').toBeGreaterThanOrEqual(1);
			// The reference gap: the whitespace between two items that share a
			// row, which is what a wrap or trailing mark is narrowed to
			expect(wraps[0], 'at least two items share the first row').toBeGreaterThan(1);
			const reference_gap = items[1].left - items[0].right;

			const centred_on_previous_row_end = (
				marker_el: HTMLElement,
				previous: (typeof items)[number],
				name: string
			) => {
				const m = rounded(marker_el);
				expect(
					Math.abs(m.cx - (previous.right + reference_gap / 2)),
					`${name} centre`
				).toBeLessThanOrEqual(HALF_PIXEL);
				expect(Math.abs(m.top - previous.top), `${name} top`).toBeLessThanOrEqual(HALF_PIXEL);
				expect(Math.abs(m.height - previous.height), `${name} height`).toBeLessThanOrEqual(
					HALF_PIXEL
				);
			};

			// A marker exists only where the gap is near the viewport, so the
			// rule is asserted on the wraps that have one
			let asserted = 0;
			for (const i of wraps) {
				const marker_el = find_marker(grid, i);
				if (!marker_el) continue;
				centred_on_previous_row_end(marker_el, items[i - 1], `marker ${i}`);
				asserted++;
			}
			// The trailing marker follows the same rule after the last item
			const trailing = find_marker(grid, items.length);
			if (trailing) {
				centred_on_previous_row_end(trailing, items[items.length - 1], 'trailing marker');
				asserted++;
			}
			expect(asserted, 'at least one wrap or trailing marker was on screen').toBeGreaterThan(0);
		});
	});

	describe('overlapping nodes under a node selection', () => {
		// Selected nodes share one lift, so of two selected neighbours the later
		// one is painted on top and the seam stays on its leading edge. Only the
		// last node of a range moves its trailing seam, and the gap and its
		// marker must agree on that.
		it('every seam of a selected range sits on its marker and takes the click', async () => {
			const style = document.createElement('style');
			style.textContent = `
				.story .buttons:not(.empty) { gap: 0; }
				.story .buttons > [data-type='node'] ~ [data-type='node'] { margin-inline-start: -32px; }
				.story .buttons > [data-type='node'][data-selected] { z-index: 1; }
			`;
			document.head.append(style);
			try {
				const session = make_story_session(4);
				const { container } = await render(SveditTest, { session });
				await settle();
				const buttons = find_buttons_array(container)!;
				const items = find_nodes(buttons).map(rounded);
				expect(items[1].left, 'the buttons overlap').toBeLessThan(items[0].right - 16);

				const path = ['page_1', 'body', 0, 'buttons'];
				let asserted = 0;
				for (const [anchor, focus] of [
					[0, 3],
					[3, 0],
					[0, 4],
					[1, 2]
				]) {
					session.selection = {
						type: 'node',
						path,
						anchor_offset: anchor,
						focus_offset: focus
					};
					await settle();
					const range = `range ${anchor}→${focus}`;
					for (let offset = 1; offset < 4; offset++) {
						const gap_el = find_mid_gap(buttons, offset);
						const marker_el = find_marker(buttons, offset);
						if (!gap_el.classList.contains('positioned') || !marker_el) continue;
						const sel = selectable_of(gap_el)!;
						const s = rounded(sel);
						const m = rounded(marker_el);
						expect(
							Math.abs(s.cx - m.cx),
							`${range}, seam ${offset}: gap on marker`
						).toBeLessThanOrEqual(HALF_PIXEL);
						// The seam is the leading edge of the node painted on top: the
						// node before it only when that one ends the range
						const lifted = offset === Math.max(anchor, focus);
						const edge = lifted
							? rounded(find_node(buttons, offset - 1)).right
							: rounded(find_node(buttons, offset)).left;
						expect(
							Math.abs(s.cx - edge),
							`${range}, seam ${offset}: on the visible edge`
						).toBeLessThanOrEqual(HALF_PIXEL);
						marker_el.scrollIntoView({ block: 'center', inline: 'center' });
						const at = rounded(marker_el);
						const hit = document.elementFromPoint(at.cx, rounded(sel).cy);
						expect(
							hit === sel || sel.contains(hit),
							`${range}, seam ${offset}: takes the click`
						).toBe(true);
						asserted++;
					}
				}
				expect(asserted, 'at least one seam was on screen').toBeGreaterThan(0);
			} finally {
				style.remove();
			}
		});
	});

	describe('a row array scrolled far along (carousel)', () => {
		// The array's flow box measures the row's direction and reference gap
		// from its first two nodes. Scrolled far along, node 0 is past the
		// overscan; if it lost its anchor name, every on-screen seam of the
		// array would lose its centre. So while anything of an array is near,
		// its first two nodes stay named.
		it('keeps the first two nodes named while any of the array is near', async () => {
			const session = make_story_session(4);
			const { container } = await render(SveditTest, { session });
			await settle();
			const registry = context().visibility_registry!;

			const buttons = find_buttons_array(container)!;
			const nodes = find_nodes(buttons);
			expect(nodes.length).toBe(4);
			const anchor_name = (el: Element) => getComputedStyle(el).getPropertyValue('anchor-name');
			for (const n of nodes) expect(anchor_name(n), 'named at rest').not.toBe('none');

			// Cull nodes 0 and 2 the way the overscan observer does for a row
			// scrolled far along, without scrolling or window focus
			const near = registry.array_state(buttons)!.near;
			near.set(nodes[0].id, false);
			near.set(nodes[2].id, false);
			await settle();

			// Node 0 leads the array, and the array still has near nodes, so it
			// keeps its names: the flow box reads them
			expect(anchor_name(nodes[0]), 'node 0 anchor name').not.toBe('none');
			// Node 2 does not lead, so culling releases its names
			expect(anchor_name(nodes[2]), 'node 2 anchor name').toBe('none');
		});
	});
});
