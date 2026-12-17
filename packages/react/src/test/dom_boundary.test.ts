/**
 * The DOM carries no paths and no offsets. The editor's DOM index maps a gap
 * to its array and offset, computed on read, and back; and every element that
 * carries an anchor name carries the one the public helpers give for its
 * path. Nodes, arrays and properties are in dom_access.test.ts.
 */
import { describe, it, expect } from 'vitest';
import { render } from 'vitest-browser-react';
import { createElement } from 'react';
import SveditTest from './testing_components/SveditTest.js';
import {
	Session,
	array_anchor_name,
	array_id_of,
	gap_of,
	node_anchor_name,
	property_anchor_name,
	serialize_path
} from '../lib/index.js';
import type { DocumentPath } from '../lib/types.js';
import { gap_at } from '@svedit/demo-shared/src/test_dom.js';
import {
	settle,
	make_story_session,
	find_buttons_array,
	find_first_gap,
	find_last_gap,
	find_mid_gap,
	context
} from './test_utils.js';

describe('DOM to model boundary', () => {
	it('resolves a gap to its array and offset, and back', async () => {
		const session = make_story_session(3);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();

		const buttons = find_buttons_array(container)!;
		const array_path: DocumentPath = ['page_1', 'body', 0, 'buttons'];

		// Model to DOM: every insertion point of the array, both edges
		// included, resolves to the gap element that sits there.
		for (let offset = 0; offset <= 3; offset++) {
			expect(gap_at(container, array_path, offset), `gap ${offset}`).toBe(
				offset === 0
					? find_first_gap(buttons)
					: offset === 3
						? find_last_gap(buttons)
						: find_mid_gap(buttons, offset)
			);
		}

		// DOM to model: the same gap reports the array and the offset back,
		// and so does any element inside it.
		const mid = find_mid_gap(buttons, 2)!;
		expect(gap_of(mid)).toEqual({ path: array_path, offset: 2 });
		expect(gap_of(mid.querySelector('.svedit-selectable'))).toEqual({
			path: array_path,
			offset: 2
		});
		expect(gap_of(buttons)).toBeNull();

		// The offset is computed on read, so an insert above moves it with
		// nothing in the DOM rewritten.
		session.selection = { type: 'node', path: array_path, anchor_offset: 0, focus_offset: 0 };
		await settle();
		const tr = session.tr;
		session.config.inserters!.button(tr);
		session.apply(tr);
		await settle();

		expect(mid.isConnected).toBe(true);
		expect(gap_of(mid)).toEqual({ path: array_path, offset: 3 });
		expect(gap_at(container, array_path, 3)).toBe(mid);
	});

	// The public helpers (README, "Anchor names") are how an overlay finds an
	// element, and the components spell the same formats by name. A rename
	// has to change both.
	it('every element carries the anchor name the public helpers give for its path', async () => {
		// One story mounted twice in the body, so copy names are covered.
		const story = make_story_session(2);
		const body = story.get(['page_1', 'body']) as { nodes: string[] };
		const doc = {
			...story.doc,
			nodes: {
				...story.doc.nodes,
				page_1: { ...story.doc.nodes.page_1, body: { ...body, nodes: ['story_1', 'story_1'] } }
			}
		};
		const session = new Session(story.schema, doc, story.config);
		const { container } = await render(createElement(SveditTest, { session }));
		await settle();
		const ctx = context();
		const names_of = (el: Element) =>
			getComputedStyle(el)
				.getPropertyValue('anchor-name')
				.split(',')
				.map((name) => name.trim());
		const named = (selector: string) =>
			[...container.querySelectorAll<HTMLElement>(selector)].filter(
				(el) => names_of(el)[0] !== 'none'
			);

		let nodes = 0;
		for (const el of named('[data-type="node"]:not(.empty-node-placeholder)')) {
			const path = ctx.path_of(el)!;
			expect(names_of(el), serialize_path(path)).toContain(node_anchor_name(session, path));
			nodes++;
		}
		let properties = 0;
		for (const el of named('[data-type="text"], [data-type="property"]')) {
			const path = ctx.path_of(el)!;
			expect(names_of(el), serialize_path(path)).toEqual([property_anchor_name(session, path)]);
			properties++;
		}
		let arrays = 0;
		for (const el of named('[data-type="node_array"]')) {
			const path = ctx.path_of(el)!;
			expect(names_of(el), serialize_path(path)).toEqual([array_anchor_name(session, path)]);
			expect(el.dataset.arrayId, serialize_path(path)).toBe(array_id_of(session, path));
			arrays++;
		}
		expect(nodes, 'nodes').toBeGreaterThan(2);
		expect(properties, 'properties').toBeGreaterThan(2);
		expect(arrays, 'arrays').toBeGreaterThan(1);
	});
});
