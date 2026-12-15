import { define_document_schema } from '@svedit/core';
import { document_schema } from './demo_schema.js';

const buttons = { type: 'node_array', node_types: ['button'], default_node_type: 'button' };
const body = document_schema.page.properties.body;

/** The demo schema with a `pair`: one node that holds two node arrays, for tests. */
export const pair_schema = define_document_schema({
	...document_schema,
	page: {
		...document_schema.page,
		properties: {
			...document_schema.page.properties,
			body: { ...body, node_types: [...body.node_types, 'pair'] }
		}
	},
	pair: { kind: 'block', properties: { first: buttons, second: buttons } }
} as never) as unknown as typeof document_schema;

/** A page whose body is one pair, with the buttons `a_0`, `a_1` and `b_0`, `b_1`. */
export function pair_document() {
	const nodes: Record<string, Record<string, unknown>> = {};
	for (const id of ['a_0', 'a_1', 'b_0', 'b_1']) {
		nodes[id] = {
			id,
			type: 'button',
			content: { content: id, marks: [], annotations: [] },
			href: '#'
		};
	}
	nodes.pair_1 = {
		id: 'pair_1',
		type: 'pair',
		first: { nodes: ['a_0', 'a_1'], marks: [], annotations: [] },
		second: { nodes: ['b_0', 'b_1'], marks: [], annotations: [] }
	};
	nodes.page_1 = {
		id: 'page_1',
		type: 'page',
		body: { nodes: ['pair_1'], marks: [], annotations: [] },
		keywords: [],
		daily_visitors: [],
		created_at: '2025-05-30T10:39:59.987Z'
	};
	return { document_id: 'page_1', nodes };
}
