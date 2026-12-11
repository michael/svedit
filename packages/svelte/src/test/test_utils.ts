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
import { PATH_SEPARATOR, serialize_path } from '@svedit/core/src/lib/utils.js';
import { app_config } from '../routes/demo_config.js';
import { document_schema } from '@svedit/demo-shared/src/demo_schema.js';
import type { Document, DocumentPath, NodeId, PropertyDefinition } from '../lib/types.js';
import SveditContextProbe from './testing_components/SveditContextProbe.svelte';

function create_test_config() {
	return {
		...app_config,
		system_components: {
			...app_config.system_components,
			overlays: SveditContextProbe
		}
	};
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
		'[data-type="node_array"][data-path$="buttons"]:not(.empty)'
	);
}

/** Find the image-grid items node-array inside the rendered tree. */
export function find_image_grid_array(container: HTMLElement) {
	return container.querySelector<HTMLElement>(
		'[data-type="node_array"][data-path$="image_grid_items"]'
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
	const array_el = scope.querySelector(`[data-type="node_array"][data-path="${array_str}"]`);
	expect(array_el, array_str).not.toBeNull();
	const ids: NodeId[] = session.get(array_path).nodes;
	if (ids.length === 0) {
		const placeholder = array_el!.querySelector(':scope > .empty-node-placeholder');
		expect(placeholder?.getAttribute('data-path'), array_str).toBe(
			`${array_str}${PATH_SEPARATOR}0`
		);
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
		expect(el.dataset.path).toBe(path_str);
		expect(el.classList.contains('first'), `${path_str} first`).toBe(index === 0);
		expect(el.classList.contains('last'), `${path_str} last`).toBe(index === ids.length - 1);
		// The gap before a node belongs to it
		const gap = el.previousElementSibling as HTMLElement;
		expect(gap.classList.contains('node-gap'), `${path_str} gap`).toBe(true);
		expect(gap.dataset.gapOffset, `${path_str} gap`).toBe(String(index));
		count += expect_properties_match(el, session, path);
	});

	const gaps = own_elements(array_el!, '.node-gap');
	expect(
		gaps.map((gap) => Number(gap.dataset.gapOffset)),
		`${array_str} gaps`
	).toEqual(Array.from({ length: ids.length + 1 }, (_, i) => i));
	for (const gap of gaps) {
		expect(gap.dataset.gapArrayPath).toBe(array_str);
		// Gaps with a box reference the anchors of the nodes around them
		const next = gap.style.getPropertyValue('--_next').trim();
		if (!next) continue;
		const offset = Number(gap.dataset.gapOffset);
		const owner = offset === 0 ? 0 : offset - 1;
		expect(gap.style.getPropertyValue('--_ref').trim()).toBe(
			`--${array_str}${PATH_SEPARATOR}${owner}`
		);
		expect(next).toBe(`--${array_str}${PATH_SEPARATOR}${offset}`);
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
			const text_el = scope.querySelector(
				`[data-type="text"][data-path="${serialize_path(property_path)}"]`
			);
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
 * anchor names that follow the current paths. Needs every node mounted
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
		const array_el = container.querySelector(
			`[data-type="node_array"][data-path="${serialize_path([...root, name])}"]`
		)!;
		rendered += array_el.querySelectorAll('[data-type="node"]').length;
	}
	expect(rendered).toBe(count);
	// Anchor names follow the current paths, and paths are unique
	const paths = new Set<string>();
	for (const el of container.querySelectorAll<HTMLElement>(
		'[data-type="node"], [data-type="text"], [data-type="node_array"]'
	)) {
		const path_str = el.dataset.path!;
		const key = `${el.dataset.type} ${path_str}`;
		expect(paths.has(key), `duplicate ${key}`).toBe(false);
		paths.add(key);
		const anchor = el
			.getAttribute('style')
			?.match(/(?:anchor-name|--node-anchor):\s*(--[^;\s]+)/)?.[1];
		if (anchor) expect(anchor, key).toBe(`--${path_str}`);
	}
}
