/**
 * The demo toolbar's insert and delete buttons are gated on the array's
 * cardinality, so they are disabled where the action would be refused: no
 * insert into an array at its max_items, no delete that takes an array
 * below its min_items. The insert gate is core's can_insert_nodes, the
 * delete gate the demo's can_delete_selection.
 */
import { describe, it, expect } from 'vitest';
import { can_insert_nodes } from 'svedit';
import { can_delete_selection } from '@svedit/demo-shared/src/app_utils.js';
import create_test_session from './create_test_session.js';
import type { DocumentPath } from '../lib/types.js';

const LIST_PATH: DocumentPath = ['page_1', 'body', 2, 'list_items'];

/** The test session with limits on the list's two items, on a copy of the schema. */
function setup(limits: { min_items?: number; max_items?: number }) {
	const session = create_test_session();
	const schema = JSON.parse(JSON.stringify(session.schema));
	Object.assign(schema.list.properties.list_items, limits);
	session.schema = schema;
	return session;
}

function select_nodes(
	session: ReturnType<typeof create_test_session>,
	anchor_offset: number,
	focus_offset: number
) {
	session.selection = { type: 'node', path: LIST_PATH, anchor_offset, focus_offset };
}

describe('demo toolbar gates', () => {
	it('offers no insert at a caret in a full array', () => {
		const session = setup({ max_items: 2 });
		select_nodes(session, 1, 1);
		expect(can_insert_nodes(session.tr)).toBe(false);

		const roomy = setup({ max_items: 3 });
		select_nodes(roomy, 1, 1);
		expect(can_insert_nodes(roomy.tr)).toBe(true);
	});

	it('offers no delete that would take an array below its min_items', () => {
		const session = setup({ min_items: 2 });
		select_nodes(session, 0, 1);
		expect(can_delete_selection(session), 'selected node').toBe(false);
		select_nodes(session, 1, 1);
		expect(can_delete_selection(session), 'caret after a node').toBe(false);

		const roomy = setup({ min_items: 1 });
		select_nodes(roomy, 0, 1);
		expect(can_delete_selection(roomy), 'one of two selected').toBe(true);
		select_nodes(roomy, 0, 2);
		expect(can_delete_selection(roomy), 'both selected').toBe(false);
	});

	it('keeps delete for a property selection and off for a text selection', () => {
		const session = setup({ min_items: 2 });
		session.selection = { type: 'property', path: ['page_1', 'body', 0, 'image'] };
		expect(can_delete_selection(session)).toBe(true);
		session.selection = {
			type: 'text',
			path: ['page_1', 'body', 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		};
		expect(can_delete_selection(session)).toBe(false);
	});
});
