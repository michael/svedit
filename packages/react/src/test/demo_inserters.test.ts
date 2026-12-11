/**
 * The demo inserters are optional examples of the inserter API. Each one
 * must refuse an insert into a full array (max_items) without touching the
 * transaction, and the demo's insert UI and type cycling must work for
 * types that have no inserter.
 */
import { describe, it, expect } from 'vitest';
import { insert_node_of_type, is_node_type_insertable, get_default_node_type } from '@svedit/react';
import type { DocumentPath, Selection } from '@svedit/react';
import create_demo_session from '../routes/demo_session.js';
import { app_config } from '../routes/demo_config.js';
import { CycleNodeTypeCommand } from '../routes/commands.js';

type DemoSession = ReturnType<typeof create_demo_session>;
type ArrayDefinition = Parameters<typeof get_default_node_type>[0] & { max_items?: number };

/** The first node array in the demo document that allows `node_type`. */
function find_array_for(session: DemoSession, node_type: string) {
	for (const node of Object.values(session.doc.nodes)) {
		const properties = session.schema[node.type]?.properties ?? {};
		for (const [name, definition] of Object.entries(properties)) {
			const property = definition as { type: string; node_types?: string[] };
			if (property.type === 'node_array' && property.node_types?.includes(node_type)) {
				return { path: [node.id, name] as DocumentPath, owner_type: node.type, property: name };
			}
		}
	}
	return null;
}

/** Caps the array's property at its current length, on a copy of the schema. */
function make_full(session: DemoSession, target: NonNullable<ReturnType<typeof find_array_for>>) {
	const schema = structuredClone(session.schema);
	const definition = schema[target.owner_type].properties[target.property] as ArrayDefinition;
	definition.max_items = session.get(target.path).nodes.length;
	session.schema = schema;
}

const inserter_types = Object.keys(app_config.inserters);

function insert_with_demo_inserter(node_type: string, tr: DemoSession['tr']): unknown {
	const inserter = app_config.inserters[node_type as keyof typeof app_config.inserters];
	return inserter(tr, undefined);
}

describe('demo inserters', () => {
	it.each(inserter_types)('%s inserts a node where there is room', (node_type) => {
		const session = create_demo_session();
		const target = find_array_for(session, node_type)!;
		expect(target).not.toBeNull();
		const length = session.get(target.path).nodes.length;
		const tr = session.tr;
		tr.set_selection({ type: 'node', path: target.path, anchor_offset: 0, focus_offset: 0 });
		expect(insert_with_demo_inserter(node_type, tr)).not.toBe(false);
		expect(tr.get(target.path).nodes).toHaveLength(length + 1);
		expect(tr.get([...target.path, 0]).type).toBe(node_type);
	});

	it.each(inserter_types)(
		'%s returns false in a full array and leaves selection and document unchanged',
		(node_type) => {
			const session = create_demo_session();
			const target = find_array_for(session, node_type)!;
			make_full(session, target);
			const length = session.get(target.path).nodes.length;
			const tr = session.tr;
			const selection: Selection = {
				type: 'node',
				path: target.path,
				anchor_offset: length,
				focus_offset: length
			};
			tr.set_selection(selection);
			const doc_before = structuredClone(tr.doc);
			expect(insert_with_demo_inserter(node_type, tr)).toBe(false);
			expect(tr.ops).toEqual([]);
			expect(tr.selection).toEqual(selection);
			expect(tr.doc).toEqual(doc_before);
			// The generic path refuses the same way
			expect(insert_node_of_type(tr, node_type)).toBe(false);
			expect(tr.ops).toEqual([]);
			expect(tr.selection).toEqual(selection);
		}
	);
});

describe('demo without inserters', () => {
	it('can insert the default type of every node array', () => {
		const session = create_demo_session();
		for (const node_schema of Object.values(session.schema)) {
			for (const definition of Object.values(node_schema.properties)) {
				if ((definition as { type: string }).type !== 'node_array') continue;
				const default_type = get_default_node_type(definition as ArrayDefinition);
				if (!default_type) continue;
				expect(is_node_type_insertable(session.schema, {}, default_type)).toBe(true);
			}
		}
	});

	it('inserts a paragraph from schema defaults at a node caret', () => {
		const session = create_demo_session();
		session.config = { ...session.config, inserters: {} };
		const body: DocumentPath = [session.doc.document_id, 'body'];
		const tr = session.tr;
		tr.set_selection({ type: 'node', path: body, anchor_offset: 0, focus_offset: 0 });
		expect(insert_node_of_type(tr, 'paragraph')).toBe(true);
		session.apply(tr);
		expect(session.get([...body, 0]).type).toBe('paragraph');
		expect(session.selection).toEqual({
			type: 'text',
			path: [...body, 0, 'content'],
			anchor_offset: 0,
			focus_offset: 0
		});
	});

	it('cycles an empty node to the next type', () => {
		const session = create_demo_session();
		session.config = { ...session.config, inserters: {} };
		const body: DocumentPath = [session.doc.document_id, 'body'];
		const tr = session.tr;
		tr.set_selection({ type: 'node', path: body, anchor_offset: 0, focus_offset: 0 });
		insert_node_of_type(tr, 'paragraph');
		tr.set_selection({ type: 'node', path: body, anchor_offset: 0, focus_offset: 1 });
		session.apply(tr);

		const command = new CycleNodeTypeCommand('next', { session, editable: true });
		const next_type = command.cycle_node_state?.available_types[0];
		expect(next_type).toBeTruthy();
		command.execute();
		expect(session.get([...body, 0]).type).toBe(next_type);
	});
});
