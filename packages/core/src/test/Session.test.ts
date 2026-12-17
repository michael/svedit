import { describe, it, expect } from 'vitest';
import Session from '../lib/Session.js';
import {
	count_references,
	define_document_schema,
	fill_document_defaults,
	is_id_valid,
	validate_document_schema
} from '../lib/doc_utils.js';
import { deserialize_path, serialize_path } from '../lib/utils.js';
import create_test_session from './create_test_session.js';

describe('path serialization', () => {
	it('should preserve string and number path segment semantics', () => {
		const path = ['page_1', 'body', 0, 'items'];
		const serialized_path = serialize_path(path);

		expect(serialized_path).toBe('page_1__body__0__items');
		expect(deserialize_path(serialized_path)).toEqual(path);
	});

	it('should reject path string segments that cannot be represented in the unified format', () => {
		expect(() => serialize_path(['page.1'])).toThrow('Path segment');
		expect(() => serialize_path(['page__1'])).toThrow('Path segment');
		expect(() => serialize_path(['1_page'])).toThrow('Path segment');
	});
});

describe('schema path segment validation', () => {
	it('should throw when schema property names cannot be represented in the unified path format', () => {
		expect(
			() =>
				new Session(
					{
						page: {
							kind: 'document',
							properties: {
								'bad.property': { type: 'string' }
							}
						}
					},
					{
						document_id: 'page_1',
						nodes: {
							page_1: {
								id: 'page_1',
								type: 'page',
								'bad.property': ''
							}
						}
					},
					{}
				)
		).toThrow('Property name');
	});

	const schema_with_property = (name: string) => ({
		page: { kind: 'document' as const, properties: { [name]: { type: 'string' as const } } }
	});

	it('should accept property names with inner and trailing underscores', () => {
		for (const name of ['title', 'sub_title', 'title_', 'title-2']) {
			expect(() => validate_document_schema(schema_with_property(name))).not.toThrow();
		}
	});

	it('should reject a property name that starts with an underscore', () => {
		expect(() => validate_document_schema(schema_with_property('_x'))).toThrow(
			'Node type "page" property "_x" must not start with an underscore'
		);
	});

	it('should reject a property name that contains the path separator', () => {
		expect(() => validate_document_schema(schema_with_property('a__b'))).toThrow(
			'Property name "a__b"'
		);
	});

	it('should reject a numeric property name, which would read as a copy number', () => {
		expect(() => validate_document_schema(schema_with_property('1'))).toThrow('Property name "1"');
	});
});

describe('Session.svelte.js', () => {
	function create_default_property_schema() {
		return define_document_schema({
			page: {
				kind: 'document',
				properties: {
					body: {
						type: 'node_array',
						node_types: ['text']
					}
				}
			},
			text: {
				kind: 'text',
				properties: {
					layout: { type: 'integer', default: 1 },
					content: { type: 'text', allow_newlines: true }
				}
			}
		});
	}

	function create_default_property_session() {
		const schema = create_default_property_schema();
		let next_id = 0;

		return new Session(
			schema,
			{
				document_id: 'page_1',
				nodes: {
					page_1: {
						id: 'page_1',
						type: 'page',
						body: { nodes: [], marks: [], annotations: [] }
					}
				}
			},
			{
				generate_id: () => `generated_${++next_id}`
			}
		);
	}

	it('should be traversable', () => {
		const session = create_test_session();

		// Resolve node by id
		const page_1 = session.get('page_1');
		expect(page_1.id).toBe('page_1');
		expect(page_1.type).toBe('page');

		// Resolve node_array property
		const body = session.get(['page_1', 'body']);
		expect(body).toEqual({
			nodes: ['story_1', 'story_1', 'list_1'],
			marks: [],
			annotations: []
		});

		// Access an element of a node_array property
		const first_story = session.get(['page_1', 'body', 0]);
		expect(first_story.id).toBe('story_1');
		expect(first_story.type).toBe('story');

		// Resolve text property
		const fist_story_title = session.get(['page_1', 'body', 0, 'title']);
		expect(fist_story_title).toEqual({ content: 'First story', marks: [], annotations: [] });

		// Resolve integer_array
		const daily_visitors = session.get(['page_1', 'daily_visitors']);
		expect(daily_visitors).toEqual([10, 20, 30, 100]);

		// Resolve integer_array element
		const daily_visitors_first_day = session.get(['page_1', 'daily_visitors', 1]);
		expect(daily_visitors_first_day).toBe(20);

		// Resolve string_array
		const keywords = session.get(['page_1', 'keywords']);
		expect(keywords).toEqual(['svedit', 'editor', 'rich content']);

		// Resolve string_array element
		const first_keyword = session.get(['page_1', 'keywords', 2]);
		expect(first_keyword).toBe('rich content');

		// Resolve hierarchy using node_array
		const list_items_of_first_list = session.get(['page_1', 'body', 2, 'list_items']);
		expect(list_items_of_first_list).toEqual({
			nodes: ['list_item_1', 'list_item_2'],
			marks: [],
			annotations: []
		});

		// Resolve hierarchy using node_array and accessing an text property
		const first_list_item_content = session.get(['page_1', 'body', 2, 'list_items', 0, 'content']);
		expect(first_list_item_content).toEqual({
			content: 'first list item',
			marks: [],
			annotations: []
		});
	});

	describe('Selected node', () => {
		it('should use the lower edge of a backwards node selection', () => {
			const session = create_test_session();

			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 3,
				focus_offset: 2
			};

			expect(session.selected_node?.id).toBe('list_1');
		});
	});

	describe('Select parent', () => {
		it('should pass over nodes held by node properties', () => {
			const schema = define_document_schema({
				page: {
					kind: 'document',
					properties: {
						body: { type: 'node_array', node_types: ['pair'] }
					}
				},
				pair: {
					kind: 'block',
					properties: {
						start: { type: 'node', node_types: ['pair_item'] }
					}
				},
				pair_item: {
					kind: 'block',
					properties: {
						body: { type: 'node_array', node_types: ['text'] }
					}
				},
				text: {
					kind: 'text',
					properties: {
						content: { type: 'text', allow_newlines: true }
					}
				}
			});
			const session = new Session(
				schema,
				{
					document_id: 'page_1',
					nodes: {
						page_1: {
							id: 'page_1',
							type: 'page',
							body: { nodes: ['pair_1'], marks: [], annotations: [] }
						},
						pair_1: { id: 'pair_1', type: 'pair', start: 'pair_item_1' },
						pair_item_1: {
							id: 'pair_item_1',
							type: 'pair_item',
							body: { nodes: ['text_1'], marks: [], annotations: [] }
						},
						text_1: {
							id: 'text_1',
							type: 'text',
							content: { content: 'Text', marks: [], annotations: [] }
						}
					}
				},
				{}
			);

			session.selection = {
				type: 'text',
				path: ['page_1', 'body', 0, 'start', 'body', 0, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			};
			session.select_parent();
			expect(session.selection).toEqual({
				type: 'node',
				path: ['page_1', 'body', 0, 'start', 'body'],
				anchor_offset: 0,
				focus_offset: 1
			});

			session.select_parent();
			expect(session.selection).toEqual({
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 1
			});

			session.select_parent();
			expect(session.selection).toBeNull();
		});
	});

	describe('Path inspection', () => {
		it('should report node and property kinds correctly', () => {
			const session = create_test_session();

			const page_info = session.inspect(['page_1']);
			expect(page_info.kind).toBe('node');
			expect(page_info.type).toBe('page');

			const body_info = session.inspect(['page_1', 'body']);
			expect(body_info.kind).toBe('property');
			expect(body_info.type).toBe('node_array');

			const story_info = session.inspect(['page_1', 'body', 0]);
			expect(story_info.kind).toBe('node');
			expect(story_info.type).toBe('story');

			const title_info = session.inspect(['page_1', 'body', 0, 'title']);
			expect(title_info.kind).toBe('property');
			expect(title_info.type).toBe('text');
		});
	});

	describe('Node id validation', () => {
		it('should throw when creating a node with an id that starts with a number', () => {
			const session = create_test_session();
			const tr = session.tr;

			expect(() =>
				tr.create({
					id: '1_invalid_node',
					type: 'text',
					layout: 1,
					content: { content: 'Invalid node', marks: [], annotations: [] }
				})
			).toThrow('invalid id');
		});

		it('should accept ids with a leading or inner underscore or a trailing dash', () => {
			for (const id of ['a', '_a', 'a_b', 'a-', 'a_1']) expect(is_id_valid(id)).toBe(true);
		});

		it('should reject an id that ends with an underscore', () => {
			expect(is_id_valid('a_')).toBe(false);
			const schema = create_default_property_schema();
			const doc = {
				document_id: 'page_',
				nodes: {
					page_: { id: 'page_', type: 'page', body: { nodes: [], marks: [], annotations: [] } }
				}
			};
			expect(() => new Session(schema, doc, {})).toThrow(
				'Document page_ has an invalid id. Node ids must be'
			);
			expect(() => new Session(schema, doc, {})).toThrow('must not end with an underscore');
		});

		it('should reject an id that contains the path separator', () => {
			expect(is_id_valid('a__b')).toBe(false);
		});

		it('should throw when a document node map key does not match the node id', () => {
			const schema = create_default_property_schema();
			const doc = {
				document_id: 'page_1',
				nodes: {
					page_1: {
						id: 'different_page_id',
						type: 'page',
						body: { nodes: [], marks: [], annotations: [] }
					}
				}
			};

			expect(() => new Session(schema, doc, { generate_id: () => 'generated_1' })).toThrow(
				'does not match node id'
			);
		});

		it('should throw when generate_id returns an invalid id', () => {
			const session = create_default_property_session();
			session.config.generate_id = () => '1_invalid_node';

			expect(() => session.generate_id()).toThrow('Generated node id');
			expect(() => session.tr.generate_id()).toThrow('Generated node id');
		});

		it('should generate a valid fallback id when no generate_id function is configured', () => {
			const schema = create_default_property_schema();
			const session = new Session(
				schema,
				{
					document_id: 'page_1',
					nodes: {
						page_1: {
							id: 'page_1',
							type: 'page',
							body: { nodes: [], marks: [], annotations: [] }
						}
					}
				},
				{}
			);

			expect(session.generate_id()).toMatch(/^node_[0-9a-f-]+$/);
			expect(session.tr.generate_id()).toMatch(/^node_[0-9a-f-]+$/);
		});
	});

	describe('Property defaults', () => {
		it('should fill omitted default properties across a document copy', () => {
			const schema = create_default_property_schema();
			const doc = {
				document_id: 'page_1',
				nodes: {
					page_1: {
						id: 'page_1',
						type: 'page',
						body: { nodes: ['text_1'], marks: [], annotations: [] }
					},
					text_1: {
						id: 'text_1',
						type: 'text',
						content: { content: 'Existing text with default layout', marks: [], annotations: [] }
					}
				}
			};

			const upgraded_doc = fill_document_defaults(doc, schema);

			expect(upgraded_doc.nodes.text_1.layout).toBe(1);
			expect(doc.nodes.text_1).not.toHaveProperty('layout');
			expect(() => new Session(schema, upgraded_doc, {})).not.toThrow();
		});

		it('should leave missing node references to validation', () => {
			const schema = define_document_schema({
				page: {
					kind: 'document',
					properties: {
						body: {
							type: 'node_array',
							node_types: ['text']
						},
						featured: {
							type: 'node',
							node_types: ['text']
						}
					}
				},
				text: {
					kind: 'text',
					properties: {
						content: { type: 'text', allow_newlines: true }
					}
				}
			});
			const doc = {
				document_id: 'page_1',
				nodes: {
					page_1: {
						id: 'page_1',
						type: 'page',
						body: { nodes: ['text_1'], marks: [], annotations: [] }
					},
					text_1: {
						id: 'text_1',
						type: 'text',
						content: { content: 'Existing text', marks: [], annotations: [] }
					}
				}
			};

			const upgraded_doc = fill_document_defaults(doc, schema);

			expect(upgraded_doc.nodes.page_1.featured).toBeUndefined();
			expect(() => new Session(schema, upgraded_doc, {})).toThrow(
				'featured must be a valid node id'
			);
		});

		it('should fill omitted default properties when creating a node', () => {
			const session = create_default_property_session();
			const tr = session.tr;

			tr.create({
				id: 'text_1',
				type: 'text'
			});

			expect(tr.doc.nodes.text_1.layout).toBe(1);
			expect(tr.doc.nodes.text_1.content).toEqual({ content: '', marks: [], annotations: [] });
		});

		it('should fill omitted default properties when building a node', () => {
			const session = create_default_property_session();
			const tr = session.tr;

			const new_id = tr.build('source_text', {
				source_text: {
					id: 'source_text',
					type: 'text'
				}
			});

			expect(tr.doc.nodes[new_id].layout).toBe(1);
			expect(tr.doc.nodes[new_id].content).toEqual({ content: '', marks: [], annotations: [] });
		});
	});

	describe('Document validation', () => {
		it('should reject strings outside values and integers outside min/max', () => {
			const schema = define_document_schema({
				page: {
					kind: 'document',
					properties: {
						layout: { type: 'string', values: ['wide', 'narrow'] },
						columns: { type: 'integer', min: 1, max: 4 }
					}
				}
			});

			expect(
				() =>
					new Session(
						schema,
						{
							document_id: 'page_1',
							nodes: {
								page_1: { id: 'page_1', type: 'page', layout: 'centered', columns: 2 }
							}
						},
						{}
					)
			).toThrow('layout must be one of [wide, narrow]');

			expect(
				() =>
					new Session(
						schema,
						{
							document_id: 'page_1',
							nodes: {
								page_1: { id: 'page_1', type: 'page', layout: 'wide', columns: 5 }
							}
						},
						{}
					)
			).toThrow('columns must be between 1 and 4');
		});

		it('should reject invalid string values and integer bounds in schemas', () => {
			expect(
				() =>
					new Session(
						{
							page: {
								kind: 'document',
								properties: {
									layout: { type: 'string', values: ['wide'], default: 'narrow' }
								}
							}
						},
						{ document_id: 'page_1', nodes: {} },
						{}
					)
			).toThrow('default must be one of its allowed values');

			expect(
				() =>
					new Session(
						{
							page: {
								kind: 'document',
								properties: { columns: { type: 'integer', min: 4, max: 2 } }
							}
						},
						{ document_id: 'page_1', nodes: {} },
						{}
					)
			).toThrow('min must not be greater than max');
		});

		it('should allow overlapping annotations', () => {
			const session = create_test_session();
			const doc = structuredClone(session.doc);
			session.schema.comment = { kind: 'annotation', properties: {} };
			(session.schema.story.properties.title as any).annotation_types = ['comment'];
			doc.nodes.comment_a = { id: 'comment_a', type: 'comment' };
			doc.nodes.comment_b = { id: 'comment_b', type: 'comment' };
			doc.nodes.story_1.title.annotations = [
				{ start_offset: 0, end_offset: 5, node_id: 'comment_a' },
				{ start_offset: 4, end_offset: 10, node_id: 'comment_b' }
			];

			expect(() => new Session(session.schema, doc, session.config)).not.toThrow();
		});

		it('should allow adjacent annotations in the same text property', () => {
			const session = create_test_session();
			const doc = structuredClone(session.doc);
			session.schema.comment = { kind: 'annotation', properties: {} };
			(session.schema.story.properties.title as any).annotation_types = ['comment'];
			doc.nodes.comment_a = { id: 'comment_a', type: 'comment' };
			doc.nodes.comment_b = { id: 'comment_b', type: 'comment' };
			doc.nodes.story_1.title.annotations = [
				{ start_offset: 0, end_offset: 5, node_id: 'comment_a' },
				{ start_offset: 5, end_offset: 10, node_id: 'comment_b' }
			];

			expect(() => new Session(session.schema, doc, session.config)).not.toThrow();
		});

		it('should throw for text annotations that reference missing annotation nodes', () => {
			const session = create_test_session();
			const doc = structuredClone(session.doc);
			doc.nodes.story_1.title.annotations = [
				{ start_offset: 0, end_offset: 5, node_id: 'missing_annotation' }
			];

			expect(() => new Session(session.schema, doc, session.config)).toThrow(
				'references missing node missing_annotation'
			);
		});

		it('should throw for node arrays that reference missing nodes', () => {
			const session = create_test_session();
			const doc = structuredClone(session.doc);
			doc.nodes.page_1.body = {
				nodes: ['story_1', 'missing_node'],
				marks: [],
				annotations: []
			};

			expect(() => new Session(session.schema, doc, session.config)).toThrow(
				'references missing node missing_node'
			);
		});
	});

	describe('Transaction.set path validation', () => {
		it('should throw when set is called with a node path instead of a property path', () => {
			const session = create_test_session();
			const tr = session.tr;

			expect(() =>
				tr.set(['story_1'], {
					...session.get('story_1'),
					layout: 'image-right'
				})
			).toThrow('Transaction.set requires a path that points to a property');
		});
	});

	describe('Transaction result validation', () => {
		it('should include mark and annotation nodes when serializing reachable nodes to json', () => {
			const session = create_test_session();
			session.schema.strong = { kind: 'mark', properties: {} };
			session.schema.comment = { kind: 'annotation', properties: {} };
			(session.schema.story.properties.title as any).mark_types = ['strong'];
			(session.schema.story.properties.title as any).annotation_types = ['comment'];

			const tr = session.tr;
			tr.create({ id: 'strong_1', type: 'strong' });
			tr.create({ id: 'comment_1', type: 'comment' });
			tr.set(['story_1', 'title'], {
				content: 'First story',
				marks: [{ start_offset: 0, end_offset: 5, node_id: 'strong_1' }],
				annotations: [{ start_offset: 2, end_offset: 7, node_id: 'comment_1' }]
			});
			session.apply(tr);

			const json = session.to_json();
			expect(json.nodes.strong_1).toEqual({ id: 'strong_1', type: 'strong' });
			expect(json.nodes.comment_1).toEqual({ id: 'comment_1', type: 'comment' });
		});

		it('should count references from text marks and annotations', () => {
			const session = create_test_session();
			session.schema.strong = { kind: 'mark', properties: {} };
			session.schema.comment = { kind: 'annotation', properties: {} };
			(session.schema.story.properties.title as any).mark_types = ['strong'];
			(session.schema.story.properties.title as any).annotation_types = ['comment'];

			const doc = structuredClone(session.doc);
			doc.nodes.strong_1 = { id: 'strong_1', type: 'strong' };
			doc.nodes.comment_1 = { id: 'comment_1', type: 'comment' };
			doc.nodes.story_1.title = {
				content: 'First story',
				marks: [{ start_offset: 0, end_offset: 5, node_id: 'strong_1' }],
				annotations: [{ start_offset: 2, end_offset: 7, node_id: 'comment_1' }]
			};

			expect(count_references(session.schema, doc, 'strong_1')).toBe(1);
			expect(count_references(session.schema, doc, 'comment_1')).toBe(1);
		});

		it('should throw when applying a transaction that creates a missing node reference', () => {
			const session = create_test_session();
			const tr = session.tr;
			tr.set(['page_1', 'body'], { nodes: ['missing_node'], marks: [], annotations: [] });

			expect(() => session.apply(tr)).toThrow('references missing node missing_node');
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1', 'list_1']);
		});

		it('should throw when applying a transaction that deletes a still-referenced node', () => {
			const session = create_test_session();
			const tr = session.tr;
			tr.delete('story_1');

			expect(() => session.apply(tr)).toThrow('references missing node story_1');
			expect(session.get('story_1')).toBeDefined();
		});
	});

	describe('Deletion scenarios', () => {
		it('should delete unreferenced nodes and their children when deleting from node_array', () => {
			const session = create_test_session();

			// Initial state: body has ['story_1, 'story_1, 'list_1]
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1', 'list_1']);
			expect(session.get('list_1')).toBeDefined();
			expect(session.get('list_item_1')).toBeDefined();
			expect(session.get('list_item_2')).toBeDefined();

			// Delete the list (index 2) - it has no other references
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 2,
				focus_offset: 3
			};

			const tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			// Body should no longer contain the list
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1']);

			// List and its children should be deleted since no other references exist
			expect(session.get('list_1')).toBeUndefined();
			expect(session.get('list_item_1')).toBeUndefined();
			expect(session.get('list_item_2')).toBeUndefined();
		});

		it('should only remove reference when deleting multiply-referenced nodes', () => {
			const session = create_test_session();

			// Initial state: story is referenced twice
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1', 'list_1']);
			expect(session.get('story_1')).toBeDefined();

			// Delete first story reference (index 0)
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 1
			};

			const tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			// Body should only have one story reference now
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'list_1']);

			// Story node should still exist since it's still referenced
			expect(session.get('story_1')).toBeDefined();
		});

		it('should delete nodes when all references are removed', () => {
			const session = create_test_session();

			// Initial state: story is referenced twice
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1', 'list_1']);
			expect(session.get('story_1')).toBeDefined();

			// Delete both story references (index 0 and 1)
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 2
			};

			const tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			// Body should only contain the list
			expect(session.get(['page_1', 'body']).nodes).toEqual(['list_1']);

			// Story node should be deleted since no references remain
			expect(session.get('story_1')).toBeUndefined();
		});

		it('should properly restore deleted nodes and references on undo', () => {
			const session = create_test_session();

			// Delete the list
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 2,
				focus_offset: 3
			};

			const tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			// Verify deletion
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1']);
			expect(session.get('list_1')).toBeUndefined();
			expect(session.get('list_item_1')).toBeUndefined();
			expect(session.get('list_item_2')).toBeUndefined();

			// Undo the deletion
			session.undo();

			// Everything should be restored
			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'story_1', 'list_1']);
			expect(session.get('list_1')).toBeDefined();
			expect(session.get('list_item_1')).toBeDefined();
			expect(session.get('list_item_2')).toBeDefined();
			expect(session.get('list_1').list_items.nodes).toEqual(['list_item_1', 'list_item_2']);
		});

		it('should preserve a node that is moved into a wrapper created earlier in the same transaction', () => {
			// Reproduces the wrap-in-group pattern that is used by editors
			// built on Svedit (e.g. interface-lineage):
			//   1. tr.create({ id: wrapper, ..., children: [a, b] })
			//   2. tr.set([parent, children_property], [...without a and b])
			//
			// At step (2) the IDs `a` and `b` no longer appear in the parent's
			// array, so set()'s naive "removed = previous − new" sweep would
			// flag them for deletion. They must NOT be deleted because the
			// wrapper created in step (1) still references them.
			const session = create_test_session();

			expect(session.get(['list_1', 'list_items']).nodes).toEqual(['list_item_1', 'list_item_2']);

			const tr = session.tr;

			// Step (1): create a new list that already references list_item_1.
			// After this, list_item_1 is referenced from BOTH list_1 and list_2.
			tr.create({
				id: 'list_2',
				type: 'list',
				layout: 'square',
				list_items: { nodes: ['list_item_1'], marks: [], annotations: [] }
			});

			// Step (2): drop list_item_1 from list_1.list_items. The set()
			// call would compute removed_node_ids = ['list_item_1'], but the
			// node is still referenced by list_2 and must survive.
			tr.set(['list_1', 'list_items'], {
				nodes: ['list_item_2'],
				marks: [],
				annotations: []
			});

			session.apply(tr);

			expect(session.get(['list_1', 'list_items']).nodes).toEqual(['list_item_2']);
			expect(session.get(['list_2', 'list_items']).nodes).toEqual(['list_item_1']);
			expect(session.get('list_item_1')).toBeDefined();
		});

		it('should restore both source and destination arrays when a wrap-style move is undone', () => {
			const session = create_test_session();

			const tr = session.tr;
			tr.create({
				id: 'list_2',
				type: 'list',
				layout: 'square',
				list_items: { nodes: ['list_item_1'], marks: [], annotations: [] }
			});
			tr.set(['list_1', 'list_items'], {
				nodes: ['list_item_2'],
				marks: [],
				annotations: []
			});
			session.apply(tr);

			// Sanity-check the post-state before undoing.
			expect(session.get(['list_1', 'list_items']).nodes).toEqual(['list_item_2']);
			expect(session.get('list_2')).toBeDefined();

			session.undo();

			expect(session.get(['list_1', 'list_items']).nodes).toEqual(['list_item_1', 'list_item_2']);
			expect(session.get('list_2')).toBeUndefined();
			expect(session.get('list_item_1')).toBeDefined();
			expect(session.get('list_item_2')).toBeDefined();
		});

		it('should handle complex nested deletion scenarios', () => {
			const session = create_test_session();

			// Delete one story reference first
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 1
			};

			let tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			expect(session.get(['page_1', 'body']).nodes).toEqual(['story_1', 'list_1']);
			expect(session.get('story_1')).toBeDefined(); // Should still exist

			// Now delete the remaining story and list
			session.selection = {
				type: 'node',
				path: ['page_1', 'body'],
				anchor_offset: 0,
				focus_offset: 2
			};

			tr = session.tr;
			tr.delete_selection();
			session.apply(tr);

			expect(session.get(['page_1', 'body']).nodes).toEqual([]);
			expect(session.get('story_1')).toBeUndefined(); // Now should be deleted
			expect(session.get('list_1')).toBeUndefined();
			expect(session.get('list_item_1')).toBeUndefined();
			expect(session.get('list_item_2')).toBeUndefined();
		});
	});
});
