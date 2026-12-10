import { define_document_schema } from 'svedit';

export const document_schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: { type: 'node_array', node_types: ['paragraph'], default_node_type: 'paragraph' }
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: ['strong'], allow_newlines: true }
		}
	},
	strong: { kind: 'mark', properties: {} }
});

export const doc = {
	document_id: 'page_1',
	nodes: {
		page_1: {
			id: 'page_1',
			type: 'page',
			body: { nodes: ['paragraph_1'], marks: [], annotations: [] }
		},
		paragraph_1: {
			id: 'paragraph_1',
			type: 'paragraph',
			content: { content: 'Hello world.', marks: [], annotations: [] }
		}
	}
};
