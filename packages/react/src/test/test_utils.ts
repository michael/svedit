/**
 * Shared timing / session / DOM helpers for the browser test suite.
 *
 * Pulled out so the three spec files (focus_retention, gap_visibility,
 * selection_scroll) stay focused on their assertions instead of
 * re-implementing the same scaffolding.
 */

import { Session } from '@svedit/core';
import { app_config } from '../routes/demo_config.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import type { Document, SveditContext } from '../lib/types.js';
import SveditContextProbe from './testing_components/SveditContextProbe.js';
import NestingFixture from './testing_components/NestingFixture.js';
import {
	make_nesting_config,
	nesting_node_types,
	nesting_schema
} from '@svedit/demo-shared/src/nesting_fixture.js';
import { gap_offset_of } from '@svedit/demo-shared/src/test_dom.js';

function create_test_config() {
	return {
		...app_config,
		system_components: {
			...app_config.system_components,
			overlays: SveditContextProbe
		}
	};
}

/**
 * Wait until React has flushed the re-render and effects caused by a
 * session change (external-store updates flush in a microtask, effects
 * before the next task), the equivalent of Svelte's `tick()` and Vue's
 * `nextTick()`.
 */
export function tick() {
	return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

/** A session over the given nodes, with `page_1` as its document. */
export function make_session(nodes: Document['nodes']) {
	return new Session(document_schema, { document_id: 'page_1', nodes }, create_test_config());
}

/** Sleep one or more requestAnimationFrame ticks. */
export function raf(times = 1) {
	return new Promise<void>((resolve) => {
		let remaining = times;
		function step() {
			remaining -= 1;
			if (remaining <= 0) resolve();
			else requestAnimationFrame(step);
		}
		requestAnimationFrame(step);
	});
}

/**
 * Let React + IO + scroll-listener RAFs settle. Default values cover
 * the row-buttons-array case. Grid / wrap-flow tests can pass a longer
 * RAF count and ms tail because grid layout settles a frame or two
 * later than a fixed-width row.
 *
 */
export async function settle({ rafs = 3, ms = 60 }: { rafs?: number; ms?: number } = {}) {
	await tick();
	await raf(rafs);
	await new Promise((r) => setTimeout(r, ms));
}

/** Generous settle for image-grid / wrap-flow scenarios. */
export const settle_grid = () => settle({ rafs: 8, ms: 150 });

/**
 * Build a session with a single story whose `buttons` array holds `n` buttons.
 * Config overrides (e.g. `node_components`) are merged in.
 */
export function make_story_session(n_buttons: number, config: Record<string, unknown> = {}) {
	const button_ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < n_buttons; i++) {
		const id = `btn_${i}`;
		nodes[id] = {
			id,
			type: 'button',
			content: { content: `Action ${i + 1}`, marks: [], annotations: [] },
			href: '#'
		};
		button_ids.push(id);
	}
	nodes.story_1 = {
		id: 'story_1',
		type: 'story',
		layout: 'image-left',
		image: '',
		title: { content: 'Test story', marks: [], annotations: [] },
		description: { content: 'desc', marks: [], annotations: [] },
		buttons: { nodes: button_ids, marks: [], annotations: [] }
	};
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: ['story_1'], marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return new Session(
		document_schema,
		{ document_id: 'page_1', nodes },
		{ ...create_test_config(), ...config }
	);
}

/**
 * Build a session whose page body holds `n` nodes: paragraphs `p_<i>`, and
 * as every third node a story `s_<i>` with the buttons `b_<i>_0` and
 * `b_<i>_1`, so the body has nested node arrays.
 */
export function make_mixed_session(n: number) {
	const ids: string[] = [];
	const nodes: Document['nodes'] = {};
	const text = (content: string) => ({ content, marks: [], annotations: [] });
	for (let i = 0; i < n; i++) {
		if (i % 3 === 2) {
			const button_ids = [`b_${i}_0`, `b_${i}_1`];
			for (const id of button_ids) nodes[id] = { id, type: 'button', content: text(id), href: '#' };
			nodes[`s_${i}`] = {
				id: `s_${i}`,
				type: 'story',
				layout: 'image-left',
				image: '',
				title: text(`Story ${i}`),
				description: text(`Description ${i}`),
				buttons: { nodes: button_ids, marks: [], annotations: [] }
			};
			ids.push(`s_${i}`);
		} else {
			nodes[`p_${i}`] = { id: `p_${i}`, type: 'paragraph', content: text(`Paragraph ${i}`) };
			ids.push(`p_${i}`);
		}
	}
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: ids, marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return new Session(document_schema, { document_id: 'page_1', nodes }, create_test_config());
}

/**
 * Build a session whose page body holds `n` paragraphs `p_0` … `p_{n-1}`.
 * Config overrides (e.g. `visibility_culling: false`) are merged in.
 */
export function make_paragraph_session(n: number, config: Record<string, unknown> = {}) {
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
		{ ...create_test_config(), ...config }
	);
}

/** Build a session with a single image_grid containing `n` items. */
export function make_image_grid_session(n_items: number) {
	const item_ids: string[] = [];
	const nodes: Document['nodes'] = {};
	for (let i = 0; i < n_items; i++) {
		const id = `igi_${i}`;
		nodes[id] = {
			id,
			type: 'image_grid_item',
			image: '',
			title: { content: `Item ${i + 1}`, marks: [], annotations: [] },
			description: { content: 'desc', marks: [], annotations: [] }
		};
		item_ids.push(id);
	}
	nodes.image_grid_1 = {
		id: 'image_grid_1',
		type: 'image_grid',
		image_grid_items: { nodes: item_ids, marks: [], annotations: [] }
	};
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: ['image_grid_1'], marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return new Session(document_schema, { document_id: 'page_1', nodes }, create_test_config());
}

/** Find the (non-empty) buttons node-array inside the rendered tree. */
export function find_buttons_array(container: HTMLElement) {
	return container.querySelector<HTMLElement>(
		'[data-type="node_array"][data-array-id$="__buttons"]:not(.empty)'
	);
}

/** Find the image-grid items node-array inside the rendered tree. */
export function find_image_grid_array(container: HTMLElement) {
	return container.querySelector<HTMLElement>(
		'[data-type="node_array"][data-array-id$="__image_grid_items"]'
	);
}

/** The trailing .gap-after.last element of a node-array. */
export function find_last_gap(array_el: Element) {
	return array_el.querySelector<HTMLElement>(':scope > .node-gap.gap-after.last');
}

/** The leading .gap-before element of a node-array (skips the empty-array placeholder). */
export function find_first_gap(array_el: Element) {
	return array_el.querySelector<HTMLElement>(':scope > .node-gap.gap-before:not(.empty)');
}

/** A session over a document of the nesting fixture, with React's node components. */
export function make_nesting_session(doc: Document) {
	const node_components = Object.fromEntries(
		nesting_node_types.map((type) => [type, NestingFixture])
	);
	return new Session(nesting_schema, doc, make_nesting_config(node_components));
}

/** The document's body node-array (`page_1.body`). */
export function find_body_array(container: Element) {
	return container.querySelector<HTMLElement>(
		'[data-type="node_array"][data-array-id="page_1__body"]'
	);
}

/** The gap marker at `offset` of a node-array. */
export function find_marker(array_el: Element, offset: number) {
	return (
		[...array_el.querySelectorAll<HTMLElement>(':scope > .gap-marker')].find(
			(marker) => gap_offset_of(marker) === offset
		) ?? null
	);
}

/** A gap's hit area, the `.svedit-selectable` inside it. */
export function selectable_of(gap_el: Element | null) {
	return gap_el?.querySelector<HTMLElement>('.svedit-selectable') ?? null;
}

/**
 * A node array's items in DOM order. The empty-array placeholder also carries
 * `data-type="node"`, so it has to be excluded or an empty array reports one item.
 */
export function find_nodes(array_el: Element) {
	return Array.from(
		array_el.querySelectorAll<HTMLElement>(
			':scope > [data-type="node"]:not(.empty-node-placeholder)'
		)
	);
}

/** The mid gap at `offset` (after node `offset - 1`) of a node-array, by DOM order; never an edge gap. */
export function find_mid_gap(array_el: Element, offset: number) {
	return (
		array_el.querySelectorAll<HTMLElement>(':scope > .node-gap.gap-after:not(.last)')[offset - 1] ??
		null
	);
}

/** The Svedit context, published by the context probe (a config's `overlays`). */
export function context(): SveditContext {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

/** A text property value without marks or annotations. */
export const t = (content: string) => ({ content, marks: [], annotations: [] });
/** A node array value without marks or annotations. */
export const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });
