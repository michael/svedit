/**
 * A small document model for the bindings' tests of children that open with
 * the selection: a strip of three tabs and an accordion of three items, each
 * a <details> element. Its styles are in reveal_fixture.css; each binding
 * brings the node components.
 */
import { define_document_schema, fill_document_defaults } from '@svedit/core';
import type { Document, DocumentNode, DocumentSchema } from '@svedit/core';
import { nf_array, nf_text } from './nesting_fixture.js';

// Widened, as the editor components take a session of any schema
export const reveal_schema: DocumentSchema = define_document_schema({
	rv_page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['rv_text', 'rv_tabs', 'rv_accordion'],
				default_node_type: 'rv_text'
			}
		}
	},
	rv_text: {
		kind: 'text',
		properties: { content: { type: 'text', mark_types: [], allow_newlines: true } }
	},
	// The label lives in the strip, the panel below
	rv_tabs: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['rv_tab'], default_node_type: 'rv_tab' }
		}
	},
	rv_tab: {
		kind: 'block',
		properties: {
			label: { type: 'text', mark_types: [], allow_newlines: false },
			content: { type: 'node_array', node_types: ['rv_text'], default_node_type: 'rv_text' }
		}
	},
	// The answer is collapsed until revealed
	rv_accordion: {
		kind: 'block',
		properties: {
			items: { type: 'node_array', node_types: ['rv_item'], default_node_type: 'rv_item' }
		}
	},
	rv_item: {
		kind: 'block',
		properties: {
			question: { type: 'text', mark_types: [], allow_newlines: false },
			answer: { type: 'node_array', node_types: ['rv_text'], default_node_type: 'rv_text' }
		}
	}
});

/** The fixture's node types, each of which needs a node component. */
export const reveal_node_types = Object.keys(reveal_schema);

/**
 *   body         [p_1, tabs_1, accordion_1]
 *   tabs_1       items [tab_a, tab_b, tab_c], each with a label and the panel [tab_<x>_p]
 *   accordion_1  items [item_a, item_b, item_c], each with a question and the answer [answer_<x>]
 */
export function reveal_doc(): Document {
	const nodes: Record<string, DocumentNode> = {};
	const add = (node: DocumentNode) => {
		nodes[node.id] = node;
		return node.id;
	};
	const tabs = ['a', 'b', 'c'].map((x) =>
		add({
			id: `tab_${x}`,
			type: 'rv_tab',
			label: nf_text(`Tab ${x}`),
			content: nf_array([
				add({ id: `tab_${x}_p`, type: 'rv_text', content: nf_text(`Panel ${x}`) })
			])
		})
	);
	const items = ['a', 'b', 'c'].map((x) =>
		add({
			id: `item_${x}`,
			type: 'rv_item',
			question: nf_text(`Question ${x}`),
			answer: nf_array([
				add({ id: `answer_${x}`, type: 'rv_text', content: nf_text(`Answer ${x}`) })
			])
		})
	);
	const body = [
		add({ id: 'p_1', type: 'rv_text', content: nf_text('Before.') }),
		add({ id: 'tabs_1', type: 'rv_tabs', items: nf_array(tabs) }),
		add({ id: 'accordion_1', type: 'rv_accordion', items: nf_array(items) })
	];
	add({ id: 'page_1', type: 'rv_page', body: nf_array(body) });
	return fill_document_defaults({ document_id: 'page_1', nodes }, reveal_schema);
}
