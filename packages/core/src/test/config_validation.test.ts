import { describe, it, expect } from 'vitest';
import * as core from '../lib/index.js';
import Session from '../lib/Session.js';
import {
	check_config_completeness,
	define_document_schema,
	validate_document,
	validate_document_schema
} from '../lib/doc_utils.js';
import type { DocumentSchema, SessionConfig } from '../lib/types.js';
import create_test_session from './create_test_session.js';

const text = (content = '') => ({ content, marks: [], annotations: [] });

/** A small schema with a document, a container, text types and range types. */
function make_schema(): DocumentSchema {
	return {
		page: {
			kind: 'document',
			properties: {
				body: {
					type: 'node_array',
					node_types: ['paragraph', 'section'],
					default_node_type: 'paragraph',
					annotation_types: ['comment']
				}
			}
		},
		section: {
			kind: 'block',
			properties: {
				title: { type: 'text', mark_types: ['strong'], allow_newlines: false },
				items: { type: 'node_array', node_types: ['paragraph'] }
			}
		},
		paragraph: {
			kind: 'text',
			properties: { content: { type: 'text', mark_types: ['strong'], allow_newlines: true } }
		},
		strong: { kind: 'mark', properties: {} },
		comment: { kind: 'annotation', properties: {} }
	} as DocumentSchema;
}

function make_config(): SessionConfig {
	return {
		node_components: { page: 'Page', section: 'Section', paragraph: 'Paragraph' }
	} as unknown as SessionConfig;
}

describe('check_config_completeness', () => {
	it('is exported from the public index, with validate_config_components', () => {
		expect(typeof core.check_config_completeness).toBe('function');
		expect(typeof core.validate_config_components).toBe('function');
	});

	it('returns no warnings for a complete setup', () => {
		expect(check_config_completeness(make_schema(), make_config())).toEqual([]);
	});

	it('does not ask for components for marks or annotations', () => {
		const warnings = check_config_completeness(make_schema(), make_config());
		expect(warnings.some((warning) => warning.includes("'strong'"))).toBe(false);
		expect(warnings.some((warning) => warning.includes("'comment'"))).toBe(false);
	});

	it('warns once for a node type without a component, with a hint', () => {
		const config = make_config();
		delete (config.node_components as Record<string, unknown>).paragraph;
		const warnings = check_config_completeness(make_schema(), config);
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("'paragraph'");
		expect(warnings[0]).toContain('config.node_components');
	});

	it('warns for unreachable types of any kind', () => {
		const schema = make_schema();
		schema.emphasis = { kind: 'mark', properties: {} };
		schema.orphan_block = {
			kind: 'block',
			properties: { body: { type: 'node_array', node_types: ['paragraph'] } }
		} as DocumentSchema[string];
		const warnings = check_config_completeness(schema, make_config());
		expect(warnings).toHaveLength(2);
		expect(warnings.find((warning) => warning.includes("'emphasis'"))).toContain(
			'not reachable from any document type'
		);
		expect(warnings.find((warning) => warning.includes("'orphan_block'"))).toContain(
			"kind 'block'"
		);
	});

	it('treats a type referenced only by an unreachable type as unreachable', () => {
		const schema = make_schema();
		schema.underline = { kind: 'mark', properties: {} };
		schema.orphan_text = {
			kind: 'text',
			properties: { content: { type: 'text', mark_types: ['underline'], allow_newlines: true } }
		} as DocumentSchema[string];
		const warnings = check_config_completeness(schema, make_config());
		expect(warnings.some((warning) => warning.includes("'underline'"))).toBe(true);
		expect(warnings.some((warning) => warning.includes("'orphan_text'"))).toBe(true);
	});

	it('skips the reachability check when the schema has no document type', () => {
		const schema = make_schema();
		delete schema.page;
		const warnings = check_config_completeness(schema, make_config());
		expect(warnings.some((warning) => warning.includes('not reachable'))).toBe(false);
	});

	it('warns once per non-insertable default type, naming every array', () => {
		const schema = make_schema();
		// A required node reference without a default cannot be built from defaults
		schema.paragraph.properties.source = { type: 'node', node_types: ['section'] };
		const section_items = schema.section.properties.items as { default_node_type?: string };
		section_items.default_node_type = 'paragraph';
		const warnings = check_config_completeness(schema, make_config());
		expect(warnings).toHaveLength(1);
		expect(warnings[0]).toContain("'paragraph'");
		expect(warnings[0]).toContain('page.body');
		expect(warnings[0]).toContain('section.items');
		expect(warnings[0]).toContain("config.inserters['paragraph']");
	});

	it('accepts a non-constructible default type with a custom inserter', () => {
		const schema = make_schema();
		schema.paragraph.properties.source = { type: 'node', node_types: ['section'] };
		const config = make_config();
		config.inserters = { paragraph: () => {} };
		expect(check_config_completeness(schema, config)).toEqual([]);
	});

	it('accepts a missing config', () => {
		const warnings = check_config_completeness(make_schema(), undefined);
		expect(warnings).toHaveLength(3);
		expect(warnings.every((warning) => warning.includes('config.node_components'))).toBe(true);
	});

	it('finds nothing missing in the core test session config', () => {
		const session = create_test_session();
		expect(check_config_completeness(session.schema, session.config)).toEqual([]);
	});
});

describe('validate_document_schema rejects range types in node_types', () => {
	it('throws for a mark type', () => {
		const schema = make_schema();
		(schema.page.properties.body as { node_types: string[] }).node_types.push('strong');
		expect(() => validate_document_schema(schema)).toThrow(
			/Node type "page" property "body" node_types must not reference range types .*got: strong/
		);
	});

	it('throws for an annotation type in a single node property', () => {
		const schema = make_schema();
		schema.section.properties.note = { type: 'node', node_types: ['comment'] };
		expect(() => validate_document_schema(schema)).toThrow(
			/property "note" node_types must not reference range types .*got: comment.*mark_types or annotation_types/
		);
	});

	it('accepts the schema without range types in node_types', () => {
		expect(() => validate_document_schema(make_schema())).not.toThrow();
	});
});

describe('validate_document rejects reference cycles', () => {
	const schema = define_document_schema({
		page: {
			kind: 'document',
			properties: { body: { type: 'node_array', node_types: ['box', 'frame', 'paragraph'] } }
		},
		box: {
			kind: 'block',
			properties: {
				children: { type: 'node_array', node_types: ['box', 'frame', 'paragraph'] }
			}
		},
		frame: {
			kind: 'block',
			properties: { content: { type: 'node', node_types: ['box', 'frame'] } }
		},
		paragraph: { kind: 'text', properties: { content: { type: 'text', allow_newlines: true } } }
	}) as DocumentSchema;

	const box = (id: string, children: string[]) => ({
		id,
		type: 'box',
		children: { nodes: children, marks: [], annotations: [] }
	});
	const frame = (id: string, content: string) => ({ id, type: 'frame', content });
	const page = (children: string[]) => ({
		id: 'page_1',
		type: 'page',
		body: { nodes: children, marks: [], annotations: [] }
	});
	const paragraph = { id: 'paragraph_1', type: 'paragraph', content: text('hi') };

	it('throws for a cycle between two nodes, naming the cycle', () => {
		const doc = {
			document_id: 'page_1',
			nodes: {
				page_1: page(['box_a']),
				box_a: box('box_a', ['box_b']),
				box_b: box('box_b', ['box_a'])
			}
		};
		expect(() => validate_document(doc, schema)).toThrow(
			'Document contains a reference cycle: box_a -> box_b -> box_a.'
		);
	});

	it('throws for a node that contains itself through a node property', () => {
		const doc = {
			document_id: 'page_1',
			nodes: { page_1: page(['frame_a']), frame_a: frame('frame_a', 'frame_a') }
		};
		expect(() => validate_document(doc, schema)).toThrow('reference cycle: frame_a -> frame_a');
	});

	it('throws for a cycle through the document node', () => {
		const doc = {
			document_id: 'page_1',
			nodes: { page_1: page(['box_a']), box_a: box('box_a', ['page_1']) }
		};
		const looping_schema = structuredClone(schema);
		(looping_schema.box.properties.children as { node_types: string[] }).node_types.push('page');
		expect(() => validate_document(doc, looping_schema)).toThrow(
			'reference cycle: page_1 -> box_a -> page_1'
		);
	});

	it('accepts shared nodes, which are not cycles', () => {
		const doc = {
			document_id: 'page_1',
			nodes: {
				page_1: page(['box_a', 'box_b', 'box_a', 'frame_a']),
				box_a: box('box_a', ['paragraph_1']),
				box_b: box('box_b', ['box_a', 'paragraph_1']),
				frame_a: frame('frame_a', 'box_b'),
				paragraph_1: paragraph
			}
		};
		expect(() => validate_document(doc, schema)).not.toThrow();
	});

	it('walks deep documents without overflowing the stack', () => {
		const nodes: Record<string, unknown> = {};
		const depth = 20000;
		for (let i = 0; i < depth; i++) {
			nodes[`box_${i}`] = box(`box_${i}`, i + 1 < depth ? [`box_${i + 1}`] : []);
		}
		nodes.page_1 = page(['box_0']);
		const doc = { document_id: 'page_1', nodes } as Parameters<typeof validate_document>[0];
		expect(() => validate_document(doc, schema)).not.toThrow();
	});

	it('makes the Session constructor refuse a cyclic document', () => {
		const doc = {
			document_id: 'page_1',
			nodes: {
				page_1: page(['box_a']),
				box_a: box('box_a', ['box_b']),
				box_b: box('box_b', ['box_a'])
			}
		};
		expect(() => new Session(schema, doc, {})).toThrow('reference cycle');
	});
});

describe('create_test_session', () => {
	it('gives each session its own schema, document and config registries', () => {
		const first = create_test_session();
		first.schema.paragraph.properties.extra = { type: 'string' };
		first.config.node_components.extra_type = 'Extra';
		first.config.inserters.extra_type = () => {};
		const second = create_test_session();
		expect(second.schema.paragraph.properties.extra).toBeUndefined();
		expect(second.config.node_components.extra_type).toBeUndefined();
		expect(second.config.inserters.extra_type).toBeUndefined();
		expect(second.doc).not.toBe(first.doc);
	});
});
