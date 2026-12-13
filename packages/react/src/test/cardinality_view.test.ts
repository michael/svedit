/**
 * Schema cardinality in the view. A node array holding its max_items has no
 * room, so it carries `is-full` and its gaps and markers offer no insertion
 * point, except a gap holding a node selection endpoint. An array at its
 * min_items carries `at-min`. Core enforces the limits on the model (see
 * packages/core/src/test/cardinality.test.ts); this checks what the view
 * offers.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import create_test_session from './create_test_session.js';
import { settle } from './test_utils.js';
import type { DocumentPath, Selection } from '../lib/types.js';
import { element_at, gap_offset_of } from '@svedit/demo-shared/src/test_dom.js';

const LIST_PATH: DocumentPath = ['page_1', 'body', 2, 'list_items'];
const BODY_PATH: DocumentPath = ['page_1', 'body'];

type Limits = { min_items?: number; max_items?: number };

/**
 * The test document with limits on the list's items and the page body, on a
 * copy of the schema. Culling is off, so every gap of an array with room
 * is positioned and has a box.
 */
async function setup({ list = {}, body = {} }: { list?: Limits; body?: Limits }) {
	const session = create_test_session();
	const schema = JSON.parse(JSON.stringify(session.schema));
	Object.assign(schema.list.properties.list_items, list);
	Object.assign(schema.page.properties.body, body);
	session.schema = schema;
	session.config = { ...session.config, visibility_culling: false };
	const { container } = await render(createElement(SveditTest, { session }));
	await settle();
	return { session, container };
}

function array_el(container: Element, path_str: string) {
	return element_at(container, `${path_str}`, 'node_array')!;
}

/** The gap selectables and markers of an array that have a box (are not display: none). */
function offered(array: HTMLElement) {
	const shown = (elements: Iterable<Element>) =>
		Array.from(elements).filter((el) => getComputedStyle(el).display !== 'none').length;
	return {
		full: array.classList.contains('is-full'),
		at_min: array.classList.contains('at-min'),
		gaps: shown(own_gaps(array).map((gap) => gap.querySelector('.svedit-selectable')!)),
		markers: shown(array.querySelectorAll(':scope > .gap-marker'))
	};
}

/** The gaps of the array itself, not of arrays nested in its nodes. */
function own_gaps(array: HTMLElement): HTMLElement[] {
	return Array.from(array.querySelectorAll<HTMLElement>('.node-gap')).filter(
		(gap) => gap.closest('[data-type="node_array"]') === array
	);
}

function list_items(session: ReturnType<typeof create_test_session>) {
	return session.get(LIST_PATH).nodes as string[];
}

describe('node array cardinality in the view', () => {
	beforeEach(() => {
		window.scrollTo(0, 0);
	});

	it('marks an array full and at its minimum, and a full array offers no insertion point', async () => {
		const { session, container } = await setup({ list: { min_items: 1, max_items: 3 } });
		const list = () => array_el(container, 'page_1__body__2__list_items');
		// A caret in the list's first item: the list is active, so it offers
		// its edge gaps too, and no gap holds a node selection endpoint
		const inside: Selection = {
			type: 'text',
			path: [...LIST_PATH, 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		session.selection = inside;
		await settle();
		expect(offered(list()), 'two of three').toEqual({
			full: false,
			at_min: false,
			gaps: 3,
			markers: 3
		});

		// Fill the list, then move the caret back into its first item
		const tr = session.tr;
		tr.set_selection({ type: 'node', path: LIST_PATH, anchor_offset: 2, focus_offset: 2 });
		tr.create({ id: 'list_item_3', type: 'list_item', content: text('third') });
		tr.insert_nodes(['list_item_3']);
		session.apply(tr);
		session.selection = inside;
		await settle();
		expect(list_items(session)).toHaveLength(3);
		expect(offered(list()), 'three of three').toEqual({
			full: true,
			at_min: false,
			gaps: 0,
			markers: 0
		});

		session.selection = { type: 'node', path: LIST_PATH, anchor_offset: 1, focus_offset: 3 };
		session.apply(session.tr.delete_selection());
		session.selection = inside;
		await settle();
		expect(offered(list()), 'one of three').toEqual({
			full: false,
			at_min: true,
			gaps: 2,
			markers: 2
		});
	});

	it('keeps the gaps holding node selection endpoints in a full array', async () => {
		const { session, container } = await setup({ list: { max_items: 2 } });
		const list = array_el(container, 'page_1__body__2__list_items');
		(container.querySelector('.svedit-canvas') as HTMLElement).focus();
		expect(offered(list)).toMatchObject({ full: true, gaps: 0, markers: 0 });

		// A node caret: its gap keeps its box, and its marker carries the caret
		const caret: Selection = { type: 'node', path: LIST_PATH, anchor_offset: 2, focus_offset: 2 };
		session.selection = caret;
		await settle();
		expect(offered(list)).toMatchObject({ gaps: 1, markers: 1 });
		const caret_gap = own_gaps(list).find((gap) => gap_offset_of(gap) === 2)!;
		expect(caret_gap.classList.contains('selection-endpoint')).toBe(true);
		expect(list.querySelector(':scope > .gap-marker.active')).not.toBeNull();
		expect(caret_gap.contains(window.getSelection()!.anchorNode)).toBe(true);
		expect(session.selection).toEqual(caret);

		// A node selection over the whole array keeps both endpoint gaps, so
		// the DOM selection maps back to the same model selection
		const all: Selection = { type: 'node', path: LIST_PATH, anchor_offset: 0, focus_offset: 2 };
		session.selection = all;
		await settle();
		expect(offered(list)).toMatchObject({ gaps: 2, markers: 0 });
		const dom_selection = window.getSelection()!;
		const endpoint_gap = (offset: string) =>
			own_gaps(list).find((gap) => String(gap_offset_of(gap)) === offset)!;
		expect(endpoint_gap('0').contains(dom_selection.anchorNode)).toBe(true);
		expect(endpoint_gap('2').contains(dom_selection.focusNode)).toBe(true);
		expect(session.selection).toEqual(all);
	});

	it('refuses a paste a full array has no room for, and leaves no history entry', async () => {
		const { session, container } = await setup({ body: { max_items: 3 } });
		(container.querySelector('.svedit-canvas') as HTMLElement).focus();
		const body_before = [...session.get(BODY_PATH).nodes];

		session.selection = { type: 'node', path: BODY_PATH, anchor_offset: 3, focus_offset: 3 };
		await settle();
		paste('pasted');
		await settle();
		expect(session.get(BODY_PATH).nodes, 'a full array takes none').toEqual(body_before);
		expect(session.history).toHaveLength(0);

		// A replace is judged on its net result
		session.selection = { type: 'node', path: BODY_PATH, anchor_offset: 2, focus_offset: 3 };
		await settle();
		paste('pasted');
		await settle();
		const body = session.get(BODY_PATH).nodes;
		expect(body, 'one for one').toHaveLength(3);
		expect(body.slice(0, 2)).toEqual(body_before.slice(0, 2));
		expect(session.get([...BODY_PATH, 2, 'content']).content).toBe('pasted');
		expect(session.history).toHaveLength(1);
	});
});

function text(content: string) {
	return { content, marks: [], annotations: [] };
}

/** Pastes plain text, as the clipboard hands it over. */
function paste(plain_text: string) {
	const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
	Object.defineProperty(event, 'clipboardData', {
		value: {
			items: [],
			getData: (format: string) => (format === 'text/plain' ? plain_text : '')
		}
	});
	document.dispatchEvent(event);
}
