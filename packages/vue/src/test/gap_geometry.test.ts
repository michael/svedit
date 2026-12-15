/**
 * Row gap geometry in either direction. A row array's flow box measures
 * the flow's sign once (from its first two nodes, or the writing direction)
 * and the gaps and markers place themselves in flow coordinates, so rtl,
 * row-reverse and wrap-reverse rows need nothing of their own. A node array
 * a consumer positions becomes the chrome's containing block: gaps between
 * nodes keep their place, edge gaps stop at the array's box.
 */
import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import { render } from 'vitest-browser-vue';
import { define_document_schema } from '@svedit/core';
import Session from '../lib/Session.js';
import Svedit from '../lib/Svedit.vue';
import ExtentTable from './testing_components/ExtentTable.vue';
import SveditTest from './testing_components/SveditTest.vue';
import { settle, make_story_session, find_buttons_array, find_nodes } from './test_utils.js';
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
		props: { session, editable: true, path: ['xt_doc'] }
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
			// A caret in the column, which lies in the body's column (through
			// the row): its edge gaps keep to the narrow band of a nested edge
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
			// leading gap cannot reach above it and lies over the first node,
			// no further than the band of a nested edge
			expect_edge(first.top, array_box.top, 'the first node is flush with the array');
			const leading = gap(container, CONTENT, 0);
			expect_edge(leading.top, array_box.top, 'leading gap top');
			expect_edge(leading.bottom, first.top + 8, 'leading gap reaches 8px into the node');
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

describe('gap geometry', () => {
	describe('a row array scrolled far along (carousel)', () => {
		// The array's flow box measures the row's direction and reference gap
		// from its first two nodes. Scrolled far along, node 0 is past the
		// overscan; if it lost its anchor name, every on-screen seam of the
		// array would lose its centre. So while anything of an array is near,
		// its first two nodes stay named.
		it('keeps the first two nodes named while any of the array is near', async () => {
			// Capture the overscan observer's callback, to cull nodes the way it
			// does, without scrolling or window focus
			const RealObserver = window.IntersectionObserver;
			let overscan: IntersectionObserverCallback | undefined;
			window.IntersectionObserver = class extends RealObserver {
				constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
					super(callback, options);
					if (options?.rootMargin === '500px') overscan = callback;
				}
			};
			const session = make_story_session(4);
			const { container } = await render(SveditTest, { props: { session } }).finally(() => {
				window.IntersectionObserver = RealObserver;
			});
			await settle();
			expect(overscan).toBeDefined();

			const buttons = find_buttons_array(container as HTMLElement)!;
			const nodes = find_nodes(buttons);
			expect(nodes.length).toBe(4);
			const anchor_name = (el: Element) => getComputedStyle(el).getPropertyValue('anchor-name');
			for (const n of nodes) expect(anchor_name(n), 'named at rest').not.toBe('none');

			// Cull nodes 0 and 2 the way the overscan observer does for a row
			// scrolled far along
			const far = (target: Element) =>
				({
					target,
					isIntersecting: false,
					boundingClientRect: target.getBoundingClientRect()
				}) as never;
			overscan!([far(nodes[0]), far(nodes[2])], {} as IntersectionObserver);
			await settle();

			// Node 0 leads the array, and the array still has near nodes, so it
			// keeps its names: the flow box reads them
			expect(anchor_name(nodes[0]), 'node 0 anchor name').not.toBe('none');
			// Node 2 does not lead, so culling releases its names
			expect(anchor_name(nodes[2]), 'node 2 anchor name').toBe('none');
		});
	});
});
