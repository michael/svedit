/**
 * Shared timing / session / DOM helpers for the browser test suite.
 *
 * Pulled out so the three spec files (focus_retention, gap_visibility,
 * selection_scroll) stay focused on their assertions instead of
 * re-implementing the same scaffolding.
 */

import { expect } from 'vitest';
import { tick } from 'svelte';
import Session from '../lib/Session.svelte.js';
import {
	array_anchor_name,
	array_id_of,
	node_anchor_name,
	node_key_of,
	property_anchor_name,
	serialize_path
} from '@svedit/core/src/lib/utils.js';
import { path_of } from '@svedit/core/src/lib/dom_index.js';
import { app_config } from '../routes/demo_config.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import type {
	Document,
	DocumentPath,
	NodeId,
	PropertyDefinition,
	Selection,
	SveditContext
} from '../lib/types.js';
import SveditContextProbe from './testing_components/SveditContextProbe.svelte';
import {
	element_at,
	gap_array_of,
	gap_offset_of,
	path_str_of
} from '@svedit/demo-shared/src/test_dom.js';

function create_test_config() {
	return {
		...app_config,
		system_components: {
			...app_config.system_components,
			overlays: SveditContextProbe
		}
	};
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
 * Let Svelte + IO + scroll-listener RAFs settle. Default values cover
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

/** Any session: the rendering check runs over documents of more than one schema. */
type AnySession = Session<any>;

/**
 * The elements matching `selector` that belong to `array_el` itself and not
 * to an array nested in it. Nodes a node array mark wraps (e.g. the demo's
 * section) are no direct children of their array.
 */
function own_elements(array_el: Element, selector: string) {
	return [...array_el.querySelectorAll<HTMLElement>(selector)].filter(
		(el) => el.parentElement?.closest('[data-type="node_array"]') === array_el
	);
}

/**
 * Checks a rendered node array and everything in it against the model.
 * Returns the number of node elements it checked.
 */
function expect_array_matches(scope: Element, session: AnySession, array_path: DocumentPath) {
	const array_str = serialize_path(array_path);
	const array_el = element_at(scope, array_path, 'node_array');
	expect(array_el, array_str).not.toBeNull();
	expect(array_el!.dataset.arrayId, array_str).toBe(array_id_of(session, array_path));
	const ids: NodeId[] = session.get(array_path).nodes;
	if (ids.length === 0) {
		const placeholder = array_el!.querySelector(':scope > .empty-node-placeholder');
		expect(path_str_of(placeholder), array_str).toBe(serialize_path([...array_path, 0]));
		return 1;
	}

	const node_els = own_elements(array_el!, '[data-type="node"]');
	expect(
		node_els.map((el) => el.dataset.nodeId),
		array_str
	).toEqual(ids);
	let count = ids.length;
	node_els.forEach((el, index) => {
		const path = [...array_path, index];
		const path_str = serialize_path(path);
		expect(path_str_of(el)).toBe(path_str);
		expect(el.id, `${path_str} name`).toBe(node_key_of(session, path));
		expect(el.classList.contains('first'), `${path_str} first`).toBe(index === 0);
		expect(el.classList.contains('last'), `${path_str} last`).toBe(index === ids.length - 1);
		// The gap before a node belongs to it
		const gap = el.previousElementSibling as HTMLElement;
		expect(gap.classList.contains('node-gap'), `${path_str} gap`).toBe(true);
		expect(gap_offset_of(gap), `${path_str} gap`).toBe(index);
		count += expect_properties_match(el, session, path);
	});

	const gaps = own_elements(array_el!, '.node-gap');
	expect(
		gaps.map((gap) => gap_offset_of(gap)),
		`${array_str} gaps`
	).toEqual(Array.from({ length: ids.length + 1 }, (_, i) => i));
	for (const gap of gaps) {
		expect(gap_array_of(gap)).toBe(array_str);
		// Gaps with a box reference the anchors of the nodes around them
		const next = gap.style.getPropertyValue('--_next').trim();
		if (!next) continue;
		const offset = gap_offset_of(gap)!;
		const owner = offset === 0 ? 0 : offset - 1;
		expect(gap.style.getPropertyValue('--_ref').trim()).toBe(
			node_anchor_name(session, [...array_path, owner])
		);
		// The gap after the last node names an anchor no element carries
		expect(next).toBe(
			offset < ids.length ? node_anchor_name(session, [...array_path, offset]) : '--n-__no-anchor'
		);
	}
	return count;
}

/**
 * Checks the text and node array properties of the node at `path`, rendered
 * inside `scope`. Returns the number of node elements in its node arrays.
 */
function expect_properties_match(scope: Element, session: AnySession, path: DocumentPath) {
	const node = session.get(path);
	const properties: Record<string, PropertyDefinition> = session.schema[node.type].properties;
	let count = 0;
	for (const [name, property] of Object.entries(properties)) {
		const property_path = [...path, name];
		if (property.type === 'text') {
			const text_el = element_at(scope, property_path, 'text');
			expect(text_el?.textContent, serialize_path(property_path)).toBe(node[name].content);
		} else if (property.type === 'node_array') {
			count += expect_array_matches(scope, session, property_path);
		}
	}
	return count;
}

/**
 * Checks the whole rendered document against the model: node ids, paths,
 * first/last classes and gap offsets in every node array, the content of every
 * text property, no elements left behind by removed nodes, unique paths, and
 * anchor names that are the ones the name helpers give. Needs every node mounted
 * (`visibility_culling: false` for documents taller than the viewport).
 */
export function expect_rendering_matches(container: HTMLElement, session: AnySession) {
	const root: DocumentPath = [session.document_id];
	const root_node = session.get(root);
	const properties: Record<string, PropertyDefinition> = session.schema[root_node.type].properties;
	const count = expect_properties_match(container, session, root);
	// No elements of removed nodes are left behind
	let rendered = 0;
	for (const [name, property] of Object.entries(properties)) {
		if (property.type !== 'node_array') continue;
		const array_el = element_at(container, [...root, name], 'node_array')!;
		rendered += array_el.querySelectorAll('[data-type="node"]').length;
	}
	expect(rendered).toBe(count);
	// Anchor names are the ones the name helpers give, and paths are unique
	const paths = new Set<string>();
	for (const el of container.querySelectorAll<HTMLElement>(
		'[data-type="node"], [data-type="text"], [data-type="property"], [data-type="node_array"]'
	)) {
		const path = path_of(el)!;
		const key = `${el.dataset.type} ${serialize_path(path)}`;
		expect(paths.has(key), `duplicate ${key}`).toBe(false);
		paths.add(key);
		const anchor = el
			.getAttribute('style')
			?.match(/(?:anchor-name|--node-anchor):\s*(--[^;\s]+)/)?.[1];
		if (!anchor) continue;
		const name = el.classList.contains('empty-node-placeholder')
			? `--n-__ph-${array_id_of(session, path.slice(0, -1))}`
			: el.dataset.type === 'node'
				? node_anchor_name(session, path)
				: el.dataset.type === 'text' || el.dataset.type === 'property'
					? property_anchor_name(session, path)
					: array_anchor_name(session, path);
		expect(anchor, key).toBe(name);
	}
}

/** A text property value without marks or annotations. */
export const t = (content: string) => ({ content, marks: [], annotations: [] });
/** A node array value without marks or annotations. */
export const arr = (nodes: string[]) => ({ nodes, marks: [], annotations: [] });

/** The Svedit context, published by the context probe (a config's `overlays`). */
export function context(): SveditContext {
	return (globalThis as { __svedit_ctx_for_test?: SveditContext }).__svedit_ctx_for_test!;
}

/** Puts a node caret at the start of the array, which makes it an active array. */
export async function activate(session: { selection: Selection | null }, path: DocumentPath) {
	session.selection = { type: 'node', path, anchor_offset: 0, focus_offset: 0 };
	await settle();
}

/** The document's body node-array (`page_1.body`). */
export function find_body_array(container: HTMLElement) {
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

/** A DOMRect with its centre, rounded to a tenth of a pixel for readable failures. */
export function rect(el: Element) {
	const r = el.getBoundingClientRect();
	const round = (v: number) => Math.round(v * 10) / 10;
	return {
		left: round(r.left),
		top: round(r.top),
		right: round(r.right),
		bottom: round(r.bottom),
		width: round(r.width),
		height: round(r.height),
		cx: round(r.left + r.width / 2),
		cy: round(r.top + r.height / 2)
	};
}

/** Scrolls the element into view and returns the element under its centre. */
export function hit_at_center(el: Element) {
	el.scrollIntoView({ block: 'center', inline: 'center' });
	const r = el.getBoundingClientRect();
	return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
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

/** The node at `index` of a node-array, by DOM order. */
export function find_node(array_el: Element, index: number) {
	return find_nodes(array_el)[index] ?? null;
}

/** The mid gap at `offset` (after node `offset - 1`) of a node-array, by DOM order; never an edge gap. */
export function find_mid_gap(array_el: Element, offset: number) {
	return (
		array_el.querySelectorAll<HTMLElement>(':scope > .node-gap.gap-after:not(.last)')[offset - 1] ??
		null
	);
}
