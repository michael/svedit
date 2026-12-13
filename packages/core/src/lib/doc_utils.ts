/**
 * Document utilities shared by Session and Transaction. They operate on
 * plain schema and document data, without history or reactivity.
 */

import {
	assert_path_string_segment,
	is_path_string_segment_valid,
	get_selection_range,
	get_char_length,
	char_slice,
	char_to_utf16_offset,
	utf16_to_char_offset_up,
	adjust_ranges_for_deletion,
	adjust_ranges_for_insertion,
	serialize_path,
	are_ranges_exclusive,
	for_each_reference,
	copy_name,
	copy_id,
	snapshot,
	is_complex_text
} from './utils.js';
import type {
	NodeId,
	DocumentPath,
	PrimitiveType,
	PropertyDefinition,
	NodeProperty,
	NodeArrayProperty,
	NodeSchema,
	NodeKind,
	DocumentSchema,
	Selection,
	Attachment,
	Document,
	DocumentNode,
	ValidateDocumentSchema,
	Inspection,
	DocumentOperation,
	SessionConfig,
	Text
} from './types.js';

/** Resolves a node id to a node (or undefined when it does not exist). */
export type NodeLookup = (node_id: NodeId) => DocumentNode | undefined;

/**
 * Receives what a resolved value depends on, so the Session can subscribe
 * at the finest grain: the node id at a node array index instead of the
 * whole node owning the array.
 */
export type ResolveTracker = {
	/** A property of the node is read, or the node itself is the result */
	node(node: DocumentNode): void;
	/** Only the node's type is read */
	type(node: DocumentNode): void;
	/** The node id at an index of a node array property is read */
	slot(owner: DocumentNode, property: string, index: number): void;
};

/**
 * Identity function that keeps the schema at runtime and lets the IDE
 * infer literal schema types.
 */
export function define_document_schema<S extends Record<string, NodeSchema>>(
	schema: S & ValidateDocumentSchema<S>
): S {
	return schema;
}

const PRIMITIVE_TYPES = new Set([
	'string',
	'number',
	'boolean',
	'integer',
	'datetime',
	'text',
	'string_array',
	'number_array',
	'boolean_array',
	'integer_array'
]);

/** Check if a string represents a valid primitive type. */
export function is_primitive_type(type: string): type is PrimitiveType {
	return PRIMITIVE_TYPES.has(type);
}

/**
 * The default node type of a property that references nodes: the explicit
 * default_node_type, or the only allowed node type. Null if ambiguous.
 */
export function get_default_node_type(
	property_definition: NodeProperty | NodeArrayProperty
): string | null {
	if (!property_definition?.node_types) return null;
	const { default_node_type, node_types } = property_definition;
	return default_node_type || (node_types.length === 1 ? node_types[0] : null);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function get_property_default(property_definition: PropertyDefinition): any {
	if ('default' in property_definition) return structuredClone(property_definition.default);
	switch (property_definition.type) {
		case 'string':
			return '';
		case 'integer':
		case 'number':
			return 0;
		case 'boolean':
			return false;
		case 'text':
			return { content: '', marks: [], annotations: [] };
		case 'node_array':
			return { nodes: [], marks: [], annotations: [] };
		case 'string_array':
		case 'number_array':
		case 'boolean_array':
		case 'integer_array':
			return [];
	}
}

/**
 * Fill omitted properties with schema defaults and Svedit's built-in type
 * defaults. A convenience for schema evolution, not a migration system:
 * renames or data transformations still need explicit migrations.
 *
 * @returns A shallow copy of the node with cloned default values filled in
 */
export function fill_node_defaults(node: DocumentNode, schema: DocumentSchema): DocumentNode {
	const filled = { ...node };
	const properties = schema[node.type]?.properties ?? {};
	for (const [name, definition] of Object.entries(properties)) {
		if (filled[name] !== undefined) continue;
		const value = get_property_default(definition);
		if (value !== undefined) filled[name] = value;
	}
	return filled;
}

/**
 * Fill omitted properties with defaults across a document. This does not
 * infer values or rename fields; use it as one step of an explicit migration.
 *
 * @returns A document copy with cloned default values filled in
 */
export function fill_document_defaults(doc: Document, schema: DocumentSchema): Document {
	const nodes: Record<string, DocumentNode> = {};
	for (const [id, node] of Object.entries(doc.nodes)) nodes[id] = fill_node_defaults(node, schema);
	return { ...doc, nodes };
}

/**
 * Property keys that list range types (applied over text ranges, never
 * placed in node_types), with the node kind each key requires.
 */
const RANGE_TYPE_KEYS = [
	['mark_types', 'mark'],
	['annotation_types', 'annotation']
] as const;

/**
 * Validate a document schema: property names (path segments that do not
 * start with an underscore), enumerated string values,
 * integer bounds, referenced node types (never range types in node_types),
 * and mark/annotation type kinds.
 *
 * @throws {Error} Throws if the document schema is invalid
 */
export function validate_document_schema(document_schema: DocumentSchema): void {
	for (const [node_type, node_schema] of Object.entries(document_schema)) {
		for (const [prop_name, prop_def] of Object.entries(node_schema.properties)) {
			assert_path_string_segment(prop_name, `Property name "${prop_name}"`);
			const fail = (message: string) => {
				throw new Error(`Node type "${node_type}" property "${prop_name}" ${message}`);
			};
			// A property is named `<node name>__<property>`, which splits back only
			// while the `__` between the two parts is the first one in the name
			if (prop_name.startsWith('_')) {
				fail(
					`must not start with an underscore: "<node id>__${prop_name}" would not split back into the id and the property name.`
				);
			}

			if (prop_def.type === 'string' && prop_def.values !== undefined) {
				const { values } = prop_def;
				if (!Array.isArray(values) || values.some((value) => typeof value !== 'string')) {
					fail('values must be an array of strings.');
				}
				if (values.length === 0) fail('values must not be empty.');
				if (new Set(values).size !== values.length) fail('values must be unique.');
				if (prop_def.default !== undefined && !values.includes(prop_def.default)) {
					fail('default must be one of its allowed values.');
				}
			}

			if (prop_def.type === 'integer') {
				const { default: value, min, max } = prop_def;
				if (value !== undefined && !Number.isInteger(value)) fail('default must be an integer.');
				if (min !== undefined && !Number.isInteger(min)) fail('min must be an integer.');
				if (max !== undefined && !Number.isInteger(max)) fail('max must be an integer.');
				if (min !== undefined && max !== undefined && min > max) {
					fail('min must not be greater than max.');
				}
				if (
					value !== undefined &&
					((min !== undefined && value < min) || (max !== undefined && value > max))
				) {
					fail('default must be within its min/max range.');
				}
			}

			if (prop_def.type === 'node' || prop_def.type === 'node_array') {
				const missing = prop_def.node_types.filter((type) => !(type in document_schema));
				if (missing.length > 0) {
					fail(
						`references unknown node types: ${missing.join(', ')}. Available node types: ${Object.keys(document_schema).join(', ')}`
					);
				}
				const range_types = prop_def.node_types.filter((type) =>
					RANGE_TYPE_KEYS.some(([, kind]) => document_schema[type]?.kind === kind)
				);
				if (range_types.length > 0) {
					fail(
						`node_types must not reference range types (${RANGE_TYPE_KEYS.map(([, kind]) => kind).join(', ')}), got: ${range_types.join(', ')}. Use ${RANGE_TYPE_KEYS.map(([key]) => key).join(' or ')} instead.`
					);
				}
			}

			if (prop_def.type === 'text' || prop_def.type === 'node_array') {
				for (const [key, expected_kind] of RANGE_TYPE_KEYS) {
					const invalid = (prop_def[key] ?? []).filter(
						(type) => document_schema[type]?.kind !== expected_kind
					);
					if (invalid.length > 0) {
						fail(
							`${key} must reference node types of kind '${expected_kind}', got: ${invalid.join(', ')}.`
						);
					}
				}
			}
		}
	}
}

/**
 * Annotations are data-only overlay ranges interpreted by the app; only
 * marks render in place through components.
 *
 * @throws {Error} Throws if a kind 'annotation' type has a registered component
 */
export function validate_config_components(schema: DocumentSchema, config: SessionConfig): void {
	for (const [node_type, node_schema] of Object.entries(schema)) {
		if (node_schema.kind === 'annotation' && config?.node_components?.[node_type]) {
			throw new Error(
				`Annotation type "${node_type}" must not have a registered component. Annotations are data-only; use kind 'mark' for in-place rendered ranges.`
			);
		}
	}
}

/**
 * Check a schema and config for common setup omissions. Unlike the
 * validate_* functions this never throws: each finding is a warning that
 * names what was likely forgotten and how to fix it. Nothing calls it
 * automatically; call it in a test or a dev-only startup check:
 *
 * ```ts
 * expect(check_config_completeness(document_schema, config)).toEqual([]);
 * ```
 *
 * Findings, at most one per node type and kind of finding:
 * - a type rendered as a node (a document type, or a type listed in some
 *   node_types) has no entry in config.node_components;
 * - a type is unreachable: no document type leads to it through node_types,
 *   mark_types or annotation_types, so it can never appear or be applied;
 * - a default node type of a node array can be neither built by a custom
 *   inserter nor from schema defaults, so inserting it (Enter) fails.
 *
 * @returns Warning messages, empty when the setup looks complete
 */
export function check_config_completeness(
	schema: DocumentSchema,
	config: SessionConfig | null | undefined
): string[] {
	const warnings: string[] = [];
	const type_lists = (prop_def: PropertyDefinition) =>
		Object.entries(prop_def).filter(
			(entry): entry is [string, string[]] => entry[0].endsWith('_types') && Array.isArray(entry[1])
		);

	// Reachability from the document types, through every *_types list
	const document_types = Object.keys(schema).filter((type) => schema[type].kind === 'document');
	const reachable = new Set(document_types);
	const rendered_as_node = new Set(document_types);
	const queue = [...document_types];
	while (queue.length > 0) {
		const node_schema = schema[queue.shift()!];
		for (const prop_def of Object.values(node_schema?.properties ?? {})) {
			for (const [key, types] of type_lists(prop_def)) {
				for (const type of types) {
					if (!(type in schema)) continue;
					if (key === 'node_types') rendered_as_node.add(type);
					if (reachable.has(type)) continue;
					reachable.add(type);
					queue.push(type);
				}
			}
		}
	}

	for (const node_type of rendered_as_node) {
		if (!config?.node_components?.[node_type]) {
			warnings.push(
				`Node type '${node_type}' has no registered component and renders as UnknownNode. Add it to config.node_components.`
			);
		}
	}

	if (document_types.length > 0) {
		for (const [node_type, node_schema] of Object.entries(schema)) {
			if (reachable.has(node_type)) continue;
			warnings.push(
				`Node type '${node_type}' (kind '${node_schema.kind}') is not reachable from any document type and can never appear. Add it to the node_types, mark_types or annotation_types of a property, or remove it from the schema.`
			);
		}
	}

	// Default node types, deduped: one warning per type, naming every array
	const default_type_owners = new Map<string, string[]>();
	for (const [node_type, node_schema] of Object.entries(schema)) {
		for (const [prop_name, prop_def] of Object.entries(node_schema.properties)) {
			if (prop_def.type !== 'node_array') continue;
			const default_type = get_default_node_type(prop_def);
			if (!default_type) continue;
			const owners = default_type_owners.get(default_type) ?? [];
			owners.push(`${node_type}.${prop_name}`);
			default_type_owners.set(default_type, owners);
		}
	}
	for (const [default_type, owners] of default_type_owners) {
		if (is_node_type_insertable(schema, config, default_type)) continue;
		warnings.push(
			`Node type '${default_type}' is the default node type of ${owners.join(', ')} but cannot be inserted: ${get_default_construction_error(schema, default_type)}. Define config.inserters['${default_type}'] or give its properties defaults.`
		);
	}

	return warnings;
}

const is_text_value = (value: unknown) =>
	typeof value === 'object' &&
	value !== null &&
	typeof (value as { content: unknown }).content === 'string' &&
	Array.isArray((value as { marks: unknown }).marks) &&
	Array.isArray((value as { annotations: unknown }).annotations);

const is_number = (value: unknown) => typeof value === 'number' && !isNaN(value);

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const PRIMITIVE_VALIDATORS: Record<PrimitiveType, (value: any) => boolean> = {
	string: (value) => typeof value === 'string',
	number: is_number,
	boolean: (value) => typeof value === 'boolean',
	integer: Number.isInteger,
	datetime: (value) => typeof value === 'string' && !isNaN(Date.parse(value)),
	text: is_text_value,
	string_array: (value) => Array.isArray(value) && value.every((v) => typeof v === 'string'),
	number_array: (value) => Array.isArray(value) && value.every(is_number),
	boolean_array: (value) => Array.isArray(value) && value.every((v) => typeof v === 'boolean'),
	integer_array: (value) => Array.isArray(value) && value.every(Number.isInteger)
};

const ID_RULES =
	'Node ids must be non-empty strings that start with a letter or underscore, contain only letters, numbers, underscores, or dashes, must not contain "__" and must not end with an underscore.';

/**
 * Whether a string can be a node id. An id must not end with an underscore:
 * `<id>__<property>` splits back only while the `__` between the two parts is
 * the first one in the name.
 */
export function is_id_valid(id: string): boolean {
	return (
		typeof id === 'string' && id.length > 0 && is_path_string_segment_valid(id) && !id.endsWith('_')
	);
}

/** Generate a node id with config.generate_id (or a random UUID-based id). */
export function generate_id(config: SessionConfig): string {
	const id = config?.generate_id ? config.generate_id() : `node_${crypto.randomUUID()}`;
	if (!is_id_valid(id)) {
		throw new Error(`Generated node id ${JSON.stringify(id)} is invalid. ${ID_RULES}`);
	}
	return id;
}

/**
 * Validate a node against its schema.
 *
 * @param node - The node to validate
 * @param schema - The document schema
 * @param all_nodes - All nodes in the document to check references
 * @param options - Validation options
 * @throws {Error} Throws if the node is invalid
 */
export function validate_node(
	node: DocumentNode,
	schema: DocumentSchema,
	all_nodes: Record<string, DocumentNode> = {},
	{ require_references = true }: { require_references?: boolean } = {}
): void {
	const id = node.id;
	if (!is_id_valid(id)) throw new Error(`Node ${id} has an invalid id. ${ID_RULES}`);
	if (!node.type || !schema[node.type])
		throw new Error(`Node ${id} has an invalid type: ${node.type}`);

	// Checks one reference; returns false for a tolerated missing node.
	const check_reference = (prefix: string, ref_id: NodeId, allowed: string[] | undefined) => {
		const referenced = all_nodes[ref_id];
		if (!referenced) {
			if (require_references) throw new Error(`${prefix} references missing node ${ref_id}.`);
			return;
		}
		if (allowed && !allowed.includes(referenced.type)) {
			throw new Error(
				`${prefix} references node ${ref_id} of type ${referenced.type}, but only types [${allowed.join(', ')}] are allowed.`
			);
		}
	};

	const check_ranges = (
		prop_name: string,
		label: 'mark' | 'annotation',
		ranges: Attachment[],
		length: number,
		allowed: string[] | undefined
	) => {
		for (const [index, range] of ranges.entries()) {
			if (
				typeof range !== 'object' ||
				range === null ||
				!Number.isInteger(range.start_offset) ||
				!Number.isInteger(range.end_offset) ||
				!is_id_valid(range.node_id)
			) {
				throw new Error(
					`Node ${id} property ${prop_name} has an invalid ${label} at index ${index}. Ranges must have integer start_offset/end_offset and a valid node_id.`
				);
			}
			const prefix = `Node ${id} property ${prop_name} ${label} ${range.node_id}`;
			const span = `${range.start_offset}-${range.end_offset}`;
			if (range.start_offset < 0 || range.end_offset > length) {
				throw new Error(`${prefix} is out of bounds: ${span}, container length is ${length}.`);
			}
			if (range.start_offset >= range.end_offset) {
				throw new Error(`${prefix} must not be empty or reversed: ${span}.`);
			}
			check_reference(
				`Node ${id} property ${prop_name} ${label}`,
				range.node_id,
				allowed?.length ? allowed : undefined
			);
		}
	};

	const check_attachments = (
		prop_name: string,
		value: { marks: Attachment[]; annotations: Attachment[] },
		prop_def: { mark_types?: string[]; annotation_types?: string[] },
		length: number
	) => {
		check_ranges(prop_name, 'mark', value.marks, length, prop_def.mark_types);
		if (!are_ranges_exclusive(value.marks, length)) {
			throw new Error(
				`Node ${id} property ${prop_name} has overlapping marks. Marks must be mutually exclusive.`
			);
		}
		check_ranges(prop_name, 'annotation', value.annotations, length, prop_def.annotation_types);
	};

	for (const [prop_name, prop_def] of Object.entries(schema[node.type].properties)) {
		const value = node[prop_name];
		const invalid = (expectation: string) =>
			new Error(`Node ${id} has an invalid property: ${prop_name} must ${expectation}.`);

		if (prop_def.type === 'node') {
			if (!is_id_valid(value)) throw invalid('be a valid node id');
			check_reference(`Node ${id} property ${prop_name}`, value, prop_def.node_types);
		} else if (prop_def.type === 'node_array') {
			if (
				!value ||
				typeof value !== 'object' ||
				!Array.isArray(value.nodes) ||
				!Array.isArray(value.marks) ||
				!Array.isArray(value.annotations)
			) {
				throw invalid('be an object with nodes, marks and annotations');
			}
			if (!value.nodes.every(is_id_valid)) throw invalid('contain valid node ids');
			for (const ref_id of value.nodes) {
				check_reference(`Node ${id} property ${prop_name}`, ref_id, prop_def.node_types);
			}
			check_attachments(prop_name, value, prop_def, value.nodes.length);
		} else {
			const is_valid = PRIMITIVE_VALIDATORS[prop_def.type];
			if (is_valid && !is_valid(value)) throw invalid(`be of type ${prop_def.type}`);
			if (prop_def.type === 'string' && prop_def.values && !prop_def.values.includes(value)) {
				throw invalid(`be one of [${prop_def.values.join(', ')}]`);
			}
			if (
				prop_def.type === 'integer' &&
				((prop_def.min !== undefined && value < prop_def.min) ||
					(prop_def.max !== undefined && value > prop_def.max))
			) {
				throw invalid(
					`be between ${prop_def.min ?? '-Infinity'} and ${prop_def.max ?? 'Infinity'}`
				);
			}
			if (prop_def.type === 'text') {
				check_attachments(prop_name, value, prop_def, get_char_length(value.content));
			}
		}
	}
}

/**
 * Why schema defaults can't build a valid node of `node_type`, or null when
 * they can. A dry run of what `insert_node_of_type` does without a custom
 * inserter: fill the defaults, then validate the node (references are not
 * required, since a node built from defaults has none). Defaults leave node
 * arrays empty, so a node array with min_items above 0 is an error too.
 */
export function get_default_construction_error(
	schema: DocumentSchema,
	node_type: string
): string | null {
	const node_schema = schema[node_type];
	if (!node_schema) return `unknown node type '${node_type}'`;
	if (node_schema.kind === 'mark' || node_schema.kind === 'annotation') {
		return `'${node_type}' is a ${node_schema.kind} type, which is never inserted as a node`;
	}
	// Defaults leave node arrays empty, so a required one needs an inserter
	for (const [name, definition] of Object.entries(node_schema.properties)) {
		if (definition.type === 'node_array' && (definition.min_items ?? 0) > 0) {
			return `'${node_type}.${name}' needs at least ${definition.min_items} node(s) (min_items), which schema defaults leave empty`;
		}
	}
	try {
		validate_node(
			fill_node_defaults({ id: 'default_check', type: node_type }, schema),
			schema,
			{},
			{ require_references: false }
		);
		return null;
	} catch (error) {
		return error instanceof Error ? error.message : String(error);
	}
}

/**
 * Whether `insert_node_of_type` can insert a node of `node_type`: the config
 * has a custom inserter for it, or schema defaults build a valid node. Room
 * in the target array (min_items / max_items) is a separate check.
 */
export function is_node_type_insertable(
	schema: DocumentSchema,
	config: SessionConfig | null | undefined,
	node_type: string
): boolean {
	if (typeof config?.inserters?.[node_type] === 'function') return true;
	return get_default_construction_error(schema, node_type) === null;
}

/**
 * Validate a document against its schema.
 *
 * @throws {Error} Throws if the document is invalid
 */
export function validate_document(doc: Document, schema: DocumentSchema): void {
	if (!is_id_valid(doc.document_id))
		throw new Error(`Document ${doc.document_id} has an invalid id. ${ID_RULES}`);
	for (const [node_id, node] of Object.entries(doc.nodes)) {
		if (!is_id_valid(node_id))
			throw new Error(`Document node map contains an invalid id: ${node_id}. ${ID_RULES}`);
		if (node.id !== node_id) {
			throw new Error(`Document node map key ${node_id} does not match node id ${node.id}.`);
		}
		validate_node(node, schema, doc.nodes);
	}
	const cycle = find_reference_cycle(schema, doc.nodes, [doc.document_id]);
	if (cycle) {
		throw new Error(
			`Document contains a reference cycle: ${cycle.join(' -> ')}. A node must not contain itself, directly or through its descendants.`
		);
	}
}

/**
 * The first reference cycle reachable from `start_ids`, as the node ids
 * along it with the repeated id at both ends (for example
 * `['a', 'b', 'a']`), or null when there is none. Shared nodes (the same
 * node referenced twice) are not cycles. Iterative, so deep documents do
 * not overflow the stack. Missing nodes are skipped.
 */
export function find_reference_cycle(
	schema: DocumentSchema,
	nodes: Record<NodeId, DocumentNode>,
	start_ids: Iterable<NodeId>
): NodeId[] | null {
	const done = new Set<NodeId>();
	const on_stack = new Set<NodeId>();
	for (const start_id of start_ids) {
		if (done.has(start_id) || !nodes[start_id]) continue;
		// Each frame holds a node id and the ids it references, still to visit
		const stack: { id: NodeId; children: NodeId[]; next: number }[] = [];
		const enter = (id: NodeId) => {
			const children: NodeId[] = [];
			for_each_reference(schema, nodes[id], (child_id) => children.push(child_id));
			stack.push({ id, children, next: 0 });
			on_stack.add(id);
		};
		enter(start_id);
		while (stack.length > 0) {
			const frame = stack[stack.length - 1];
			if (frame.next === frame.children.length) {
				stack.pop();
				on_stack.delete(frame.id);
				done.add(frame.id);
				continue;
			}
			const child_id = frame.children[frame.next++];
			if (on_stack.has(child_id)) {
				const from = stack.findIndex((entry) => entry.id === child_id);
				return [...stack.slice(from).map((entry) => entry.id), child_id];
			}
			if (done.has(child_id) || !nodes[child_id]) continue;
			enter(child_id);
		}
	}
	return null;
}

/**
 * Resolve a path (or a single node id) to a node or property value.
 * Nodes are looked up through `lookup`, which lets callers observe exactly
 * which nodes a path depends on.
 */
export function resolve(
	schema: DocumentSchema,
	path: DocumentPath | string,
	lookup: NodeLookup,
	track?: ResolveTracker,
	// Whether a node result is tracked (or only how it was reached)
	track_result = true
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
): any {
	if (typeof path === 'string') {
		const node = lookup(path);
		if (node && track_result) track?.node(node);
		return node;
	}
	if (!Array.isArray(path) || path.length === 0) {
		throw new Error(`Invalid path provided ${JSON.stringify(path)}`);
	}
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	let value: any = lookup(path[0] as string);
	let kind = 'node';
	// The node and property holding the current node_array value
	let owner: DocumentNode | undefined;
	let property = '';
	for (let index = 1; index < path.length; index++) {
		const segment = path[index];
		if (kind === 'node') {
			const type = property_type(schema, value.type, String(segment));
			const next = path[index + 1];
			// An index into a node array only depends on the id at that index
			if (type === 'node_array' && (typeof next === 'number' || /^\d+$/.test(String(next))))
				track?.type(value);
			else track?.node(value);
			if (type === 'node') {
				value = lookup(value[segment]);
			} else {
				owner = value;
				property = String(segment);
				value = value[segment];
				kind =
					type === 'node_array' || type === 'text'
						? type
						: type === 'string_array' || type === 'integer_array'
							? 'values'
							: 'value';
			}
		} else if (kind === 'node_array') {
			if (segment === 'nodes') {
				value = value.nodes;
				kind = 'node_ids';
			} else if (segment === 'marks' || segment === 'annotations') {
				value = value[segment];
				kind = 'ranges';
			} else if (typeof segment === 'number' || /^\d+$/.test(segment)) {
				track?.slot(owner!, property, Number(segment));
				value = lookup(value.nodes[segment]);
				kind = 'node';
			} else {
				throw new Error(
					`Invalid path segment "${segment}" for node_array. Use "nodes", "marks" or "annotations".`
				);
			}
		} else if (kind === 'node_ids') {
			value = lookup(value[segment]);
			kind = 'node';
		} else if (kind === 'values') {
			value = value[segment];
			kind = 'value';
		} else if (kind === 'text') {
			if (segment !== 'content' && segment !== 'marks' && segment !== 'annotations') {
				throw new Error(
					`Invalid path segment "${segment}" for text. Use "content", "marks" or "annotations".`
				);
			}
			value = value[segment];
			kind = segment === 'content' ? 'value' : 'ranges';
		} else if (kind === 'ranges') {
			value = value[segment];
			kind = 'range';
		} else if (kind === 'range') {
			if (segment === 'node_id') {
				value = lookup(value.node_id);
				kind = 'node';
			} else if (segment === 'start_offset' || segment === 'end_offset') {
				value = value[segment];
				kind = 'value';
			} else {
				throw new Error(
					`Invalid path segment "${segment}" for range. Use "start_offset", "end_offset", or "node_id".`
				);
			}
		}
	}
	if (kind === 'node' && value && track_result) track?.node(value);
	return value;
}

/**
 * Roots a path at the node rendering it: [page, 'body', 3, 'content']
 * becomes [<id of that node>, 'content']. Unlike the path, the rooted path
 * doesn't change when the node's index does, so values read through it
 * aren't re-read on index shifts. Paths outside the node stay as they are.
 */
export function root_path(
	path: DocumentPath,
	owner: { id: NodeId; path: DocumentPath } | undefined
): DocumentPath {
	const prefix = owner?.path;
	if (!prefix || path.length <= prefix.length) return path;
	for (let index = 0; index < prefix.length; index++)
		if (path[index] !== prefix[index]) return path;
	return [owner.id, ...path.slice(prefix.length)];
}

/**
 * Gets a value from the document at the specified path.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function get(schema: DocumentSchema, doc: Document, path: DocumentPath | string): any {
	return resolve(schema, path, (id) => doc.nodes[id]);
}

/** The type of a property: property_type('page', 'body') => 'node_array' */
export function property_type(schema: DocumentSchema, type: string, property: string): string {
	if (typeof type !== 'string') throw new Error(`Invalid type ${type} provided`);
	if (typeof property !== 'string') throw new Error(`Invalid property ${property} provided`);
	if (property === 'type' || property === 'id') return 'string';
	if (!schema[type]) throw new Error(`Type ${type} not found in schema`);
	const definition = schema[type].properties[property];
	if (!definition) throw new Error(`Property ${property} not found in type ${type}`);
	return definition.type;
}

/** The kind of a node ('document', 'block', 'text', 'mark', or 'annotation'). */
export function kind(schema: DocumentSchema, node: DocumentNode): NodeKind {
	return schema[node.type].kind;
}

/** Type information about the value at a path (see Session.inspect). */
export function inspect(
	schema: DocumentSchema,
	path: DocumentPath,
	lookup: NodeLookup
): Inspection {
	const parent = path.length > 1 ? resolve(schema, path.slice(0, -1), lookup) : undefined;
	if (parent?.type) {
		const name = path.at(-1) as string;
		return { kind: 'property', name, ...schema[parent.type].properties[name] };
	}
	const node = resolve(schema, path, lookup);
	return { kind: 'node', id: node.id, type: node.type, properties: schema[node.type] };
}

/**
 * Apply an operation to a document draft in place. Node objects are
 * replaced, never mutated, so unchanged nodes keep their identity. Values
 * pass through `copy`, so documents don't share objects with history ops.
 */
export function apply_op(
	draft: Document,
	op: DocumentOperation,
	copy: <T>(value: T) => T = (value) => value
): void {
	const [type, arg, value] = op;
	if (type === 'set') draft.nodes[arg[0]] = { ...draft.nodes[arg[0]], [arg[1]]: copy(value) };
	else if (type === 'create') draft.nodes[arg.id] = copy(arg);
	else if (type === 'delete') delete draft.nodes[arg];
	else if (type === 'splice') apply_splice(draft, op, copy);
}

// Ops can come from outside a transaction (replay, apply_ops), where nothing
// checked them, so a malformed splice fails here with a clear error rather
// than writing wrong content.
function apply_splice(draft: Document, op: DocumentOperation, copy: <T>(value: T) => T): void {
	const [, path, start, delete_count, text, prior_ranges] = op;
	const node = Array.isArray(path) ? draft.nodes[path[0]] : undefined;
	const current = node?.[path[1]];
	if (typeof current?.content !== 'string') {
		throw new Error(`Cannot splice ${JSON.stringify(path)}: not an annotated text value`);
	}
	if (
		!Number.isInteger(start) ||
		!Number.isInteger(delete_count) ||
		start < 0 ||
		delete_count < 0 ||
		typeof text !== 'string' ||
		start + delete_count > get_char_length(current.content)
	) {
		throw new Error(`Invalid splice of ${JSON.stringify(path)}: out of bounds or malformed`);
	}
	const prior = prior_ranges && {
		marks: copy(prior_ranges.marks),
		annotations: copy(prior_ranges.annotations)
	};
	// Transactions only record splices whose clusters stay apart, but a
	// foreign splice may merge clusters across its edges (a combining mark).
	// Its grapheme counts would then shift ranges wrongly, so it is applied
	// in code units, the way rebase.ts moves the selection through it.
	let value: Text;
	if (!prior && (is_complex_text(current.content) || is_complex_text(text))) {
		const unit_start = char_to_utf16_offset(current.content, start);
		const unit_end = char_to_utf16_offset(current.content, start + delete_count);
		const next = current.content.slice(0, unit_start) + text + current.content.slice(unit_end);
		value = is_splice_stable(current.content, start, delete_count, text, unit_start, unit_end, next)
			? splice_text(current, start, delete_count, text).value
			: splice_text_by_code_units(current, start, delete_count, text).value;
	} else {
		value = splice_text(current, start, delete_count, text, prior).value;
	}
	draft.nodes[node!.id] = { ...node!, [path[1]]: value };
}

/**
 * Whether a splice of the content keeps every grapheme cluster outside the
 * edit as it was: the cluster counts add up and the new content breaks
 * clusters at both edges of the inserted text. Only then are the grapheme
 * offsets of a splice op exact in both directions.
 */
export function is_splice_stable(
	previous: string,
	start: number,
	delete_count: number,
	text: string,
	unit_start: number,
	unit_end: number,
	next: string
): boolean {
	const insert_length = get_char_length(text);
	if (get_char_length(previous.slice(unit_start, unit_end)) !== delete_count) return false;
	if (get_char_length(next) !== get_char_length(previous) - delete_count + insert_length) {
		return false;
	}
	return (
		char_to_utf16_offset(next, start) === unit_start &&
		char_to_utf16_offset(next, start + insert_length) === unit_start + text.length
	);
}

/** The ids of the nodes an operation touches. */
export function op_node_id(op: DocumentOperation): NodeId {
	if (op[0] === 'set' || op[0] === 'splice') return op[1][0];
	return op[0] === 'create' ? op[1].id : op[1];
}

/**
 * The nodes a list of ops touched, in the shape a Transaction records them.
 * Validation uses it to check only what the ops can have invalidated.
 */
export type AffectedNodes = {
	created_node_ids: readonly NodeId[];
	modified_node_ids: readonly NodeId[];
	deleted_node_ids: readonly NodeId[];
	changed_node_types: boolean;
};

// Element counts per op type; a splice carries prior ranges as a sixth
// element when it is a lossy inverse
const OP_LENGTHS: Record<string, number[]> = {
	set: [3],
	create: [2],
	delete: [2],
	splice: [5, 6]
};

const describe_op = (op: unknown): string => {
	try {
		const text = JSON.stringify(op);
		return text.length > 120 ? text.slice(0, 117) + '...' : text;
	} catch {
		return String(op);
	}
};

const is_plain_object = (value: unknown): value is Record<string, unknown> =>
	typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Checks one op against a document draft before it is applied, with the
 * guards a Transaction applies when it records the op: a known type and
 * shape, an existing target node, no id changes, no new node over an
 * existing id, no deletion of the document node, and splices within the
 * text. Ops from outside a transaction (other clients, agents, stale
 * history) pass through here, so a bad op fails with a clear error instead
 * of writing a node without id or mangling text.
 *
 * Values are not validated here; validate the result with
 * `validate_affected_nodes` once all ops are applied.
 *
 * @param options.allow_unknown_properties - Accept a `set` of a property
 *   the schema does not define (Transaction.set allows it, so the session's
 *   own history may contain such ops)
 * @throws {Error} Throws if the op must not be applied to the draft
 */
export function check_op(
	schema: DocumentSchema,
	draft: Document,
	op: DocumentOperation,
	{ allow_unknown_properties = false }: { allow_unknown_properties?: boolean } = {}
): void {
	if (!Array.isArray(op) || typeof op[0] !== 'string') {
		throw new Error(
			`Invalid operation: ${describe_op(op)}. An op is an array starting with its type.`
		);
	}
	const type = op[0];
	const lengths = OP_LENGTHS[type];
	if (!lengths) throw new Error(`Unknown operation type: ${type}`);
	if (!lengths.includes(op.length)) {
		throw new Error(
			`Malformed ${type} operation: ${describe_op(op)}. Expected ${lengths.join(' or ')} elements.`
		);
	}

	if (type === 'create') {
		const node = op[1];
		if (!is_plain_object(node) || typeof node.id !== 'string' || !is_id_valid(node.id)) {
			throw new Error(
				`Malformed create operation: ${describe_op(op)}. Expected a node with a valid id.`
			);
		}
		if (draft.nodes[node.id]) {
			throw new Error(`Cannot create node ${node.id}: a node with this id already exists.`);
		}
		return;
	}

	if (type === 'delete') {
		const id = op[1];
		if (typeof id !== 'string') {
			throw new Error(`Malformed delete operation: ${describe_op(op)}. Expected a node id.`);
		}
		if (!draft.nodes[id]) throw new Error(`Cannot delete node ${id}: it does not exist.`);
		if (id === draft.document_id) {
			throw new Error(`Cannot delete node ${id}: it is the document node.`);
		}
		return;
	}

	// set and splice address a property as [node_id, property]
	const path = op[1];
	if (
		!Array.isArray(path) ||
		path.length !== 2 ||
		typeof path[0] !== 'string' ||
		typeof path[1] !== 'string'
	) {
		throw new Error(
			`Malformed ${type} operation: ${describe_op(op)}. Expected a [node_id, property] path.`
		);
	}
	const [id, property] = path;
	const node = draft.nodes[id];
	if (!node) throw new Error(`Cannot ${type} ${JSON.stringify(path)}: node ${id} does not exist.`);
	if (property === 'id') {
		throw new Error(`Cannot ${type} ${JSON.stringify(path)}: a node id cannot change.`);
	}
	const definition = schema[node.type]?.properties?.[property];

	if (type === 'set') {
		if (property !== 'type' && !definition && !allow_unknown_properties) {
			throw new Error(
				`Cannot set ${JSON.stringify(path)}: ${property} is not a property of ${node.type}.`
			);
		}
		return;
	}

	// splice
	if (definition?.type !== 'text') {
		throw new Error(`Cannot splice ${JSON.stringify(path)}: not a text property.`);
	}
	const [, , start, delete_count, text, prior_ranges] = op;
	const content = node[property]?.content;
	if (
		typeof content !== 'string' ||
		typeof text !== 'string' ||
		!Number.isInteger(start) ||
		!Number.isInteger(delete_count) ||
		start < 0 ||
		delete_count < 0 ||
		start + delete_count > get_char_length(content)
	) {
		throw new Error(
			`Invalid splice of ${JSON.stringify(path)}: ${describe_op(op)} is out of bounds or malformed.`
		);
	}
	if (
		op.length === 6 &&
		!(
			is_plain_object(prior_ranges) &&
			Array.isArray(prior_ranges.marks) &&
			Array.isArray(prior_ranges.annotations)
		)
	) {
		throw new Error(
			`Invalid splice of ${JSON.stringify(path)}: prior ranges must have marks and annotations arrays.`
		);
	}
}

/**
 * Applies ops to a copy of a document, checking each op against the draft
 * so far with `check_op` before it is applied. Values are copied from the
 * ops. Returns the draft and the nodes the ops touched; the input document
 * is left untouched, also when an op is rejected. The result is not
 * validated (see `validate_affected_nodes`).
 *
 * @throws {Error} Throws for the first op `check_op` rejects
 */
export function apply_checked_ops(
	schema: DocumentSchema,
	doc: Document,
	ops: readonly DocumentOperation[],
	options: { allow_unknown_properties?: boolean } = {}
): { doc: Document; affected: AffectedNodes } {
	const draft: Document = { ...doc, nodes: { ...doc.nodes } };
	const created = new Set<NodeId>();
	const modified = new Set<NodeId>();
	const deleted = new Set<NodeId>();
	let changed_node_types = false;
	for (const op of ops) {
		check_op(schema, draft, op, options);
		apply_op(draft, op, snapshot);
		const id = op_node_id(op);
		if (op[0] === 'create') created.add(id);
		else if (op[0] === 'delete') deleted.add(id);
		else {
			modified.add(id);
			if (op[0] === 'set' && op[1][1] === 'type') changed_node_types = true;
		}
	}
	return {
		doc: draft,
		affected: {
			created_node_ids: [...created],
			modified_node_ids: [...modified],
			deleted_node_ids: [...deleted],
			changed_node_types
		}
	};
}

/**
 * Validates the nodes a change can have invalidated: created and modified
 * nodes, plus nodes still referencing deleted nodes or nodes whose type
 * changed. This avoids scanning the document on every apply. Shared by
 * transactions, undo and redo, and ops from outside the session.
 *
 * @throws {Error} Throws if an affected node is invalid
 */
export function validate_affected_nodes(
	schema: DocumentSchema,
	doc: Document,
	affected: AffectedNodes
): void {
	const ids = new Set([...affected.created_node_ids, ...affected.modified_node_ids]);
	// References to created nodes can only live in created or modified
	// nodes, so only deletions and type changes need a referrer scan.
	if (affected.deleted_node_ids.length > 0 || affected.changed_node_types) {
		const targets = [...ids, ...affected.deleted_node_ids];
		for (const id of get_referencing_node_ids(schema, doc, targets)) ids.add(id);
	}
	for (const id of ids) {
		const node = doc.nodes[id];
		if (node) validate_node(node, schema, doc.nodes);
	}
}

/**
 * Validates the result of ops from outside the session (see
 * `apply_ops_from_outside`) on top of `validate_affected_nodes`: no
 * reference cycle runs through a created or modified node, and no node held
 * through a `node` property or a node array entry lost its last reference
 * through the ops without being deleted (a node array set that drops a
 * block without the delete a transaction would add). Payload nodes of marks
 * and annotations are exempt: a transaction's `set` of a text or a node
 * array drops them without deleting them, so peers must accept that.
 * Nodes the ops create without referencing them are not reported either;
 * `to_json` drops unreferenced nodes.
 *
 * Only nodes whose references changed are walked. The cycle walk starts
 * at created nodes and at modified nodes that gained a reference; orphan
 * candidates come from deleted nodes and from `node` and `node_array`
 * values a modified node replaced, minus what its new version still
 * references. A splice, or a set of a string, number or text, costs
 * nothing beyond the node itself, so this stays cheap on the
 * per-keystroke path. A structural change walks the subgraph reachable
 * from the changed nodes and scans the document once when it dropped a
 * reference. Transactions are not checked for cycles.
 *
 * @param previous - The document the ops were applied to
 * @param doc - The document after the ops
 * @throws {Error} Throws if the result is invalid
 */
export function validate_ops_result(
	schema: DocumentSchema,
	previous: Document,
	doc: Document,
	affected: AffectedNodes
): void {
	validate_affected_nodes(schema, doc, affected);

	// A new cycle needs a new reference, whose source is a created node or a
	// modified node whose references changed. Nodes the modified ones held
	// structurally before and no longer hold are orphan candidates.
	const cycle_starts: NodeId[] = [...affected.created_node_ids];
	const candidates = new Set<NodeId>();
	const add_candidate = (ref_id: NodeId) => {
		if (ref_id !== doc.document_id && doc.nodes[ref_id]) candidates.add(ref_id);
	};
	for (const id of affected.modified_node_ids) {
		const before = previous.nodes[id];
		const after = doc.nodes[id];
		if (!after) continue;
		if (!before) {
			cycle_starts.push(id);
			continue;
		}
		const { added, dropped } = get_reference_changes(schema, before, after);
		if (added) cycle_starts.push(id);
		if (dropped.length === 0) continue;
		// A reference the new version of the node still holds keeps the node
		const kept = new Set<NodeId>();
		for_each_reference(schema, after, (ref_id) => kept.add(ref_id));
		for (const ref_id of dropped) if (!kept.has(ref_id)) add_candidate(ref_id);
	}
	for (const id of affected.deleted_node_ids) {
		const node = previous.nodes[id];
		if (node) for_each_structural_reference(schema, node, add_candidate);
	}

	const cycle = find_reference_cycle(schema, doc.nodes, cycle_starts);
	if (cycle) {
		throw new Error(
			`Operations create a reference cycle: ${cycle.join(' -> ')}. A node must not contain itself, directly or through its descendants.`
		);
	}

	// Any remaining reference, attachments included, keeps a candidate
	if (candidates.size === 0) return;
	for (const node of Object.values(doc.nodes)) {
		for_each_reference(schema, node, (ref_id) => {
			if (ref_id !== node.id) candidates.delete(ref_id);
		});
		if (candidates.size === 0) return;
	}
	throw new Error(
		`Operations leave node${candidates.size > 1 ? 's' : ''} ${[...candidates].join(', ')} unreferenced. Delete a node in the same ops when its last reference goes away.`
	);
}

/**
 * How the references of a node changed between two versions of it:
 * whether `after` references a node `before` did not (only then can a new
 * cycle run through it), and the ids `before` held structurally in the
 * properties that changed (orphan candidates). Only properties whose value
 * is a new object are compared, so a splice or a set of a scalar costs
 * nothing beyond the text's attachments.
 */
function get_reference_changes(
	schema: DocumentSchema,
	before: DocumentNode,
	after: DocumentNode
): { added: boolean; dropped: NodeId[] } {
	const dropped: NodeId[] = [];
	if (before.type !== after.type) {
		for_each_structural_reference(schema, before, (ref_id) => dropped.push(ref_id));
		return { added: true, dropped };
	}
	const properties = schema[after.type]?.properties;
	let added = false;
	for (const name in properties) {
		const type = properties[name].type;
		if (type !== 'node' && type !== 'node_array' && type !== 'text') continue;
		const old_value = before[name];
		const new_value = after[name];
		if (old_value === new_value) continue;
		const old_refs = new Set(get_property_references(type, old_value));
		const new_refs = get_property_references(type, new_value);
		if (!added && new_refs.some((ref_id) => !old_refs.has(ref_id))) added = true;
		if (type === 'node' && typeof old_value === 'string') dropped.push(old_value);
		else if (type === 'node_array') dropped.push(...(old_value?.nodes ?? []));
	}
	return { added, dropped };
}

/** The references of one property value, in `for_each_reference` order. */
function get_property_references(
	type: string,
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	value: any
): NodeId[] {
	if (value == null) return [];
	if (type === 'node') return typeof value === 'string' ? [value] : [];
	const ids: NodeId[] = type === 'node_array' ? [...(value.nodes ?? [])] : [];
	for (const range of value.marks ?? []) ids.push(range.node_id);
	for (const range of value.annotations ?? []) ids.push(range.node_id);
	return ids;
}

/**
 * Like `for_each_reference`, but only `node` properties and node array
 * entries: the references a transaction cascades deletes along when a set
 * drops them.
 */
function for_each_structural_reference(
	schema: DocumentSchema,
	node: DocumentNode,
	visit: (node_id: NodeId) => void
): void {
	const properties = schema[node.type]?.properties;
	for (const name in properties) {
		const type = properties[name].type;
		const value = node[name];
		if (value == null) continue;
		if (type === 'node' && typeof value === 'string') visit(value);
		else if (type === 'node_array') for (const id of value.nodes ?? []) visit(id);
	}
}

/**
 * Applies ops that come from outside the session (another client, an
 * agent, a server) to a copy of `doc`: every op is checked before it is
 * applied (`check_op`) and the result is validated (`validate_ops_result`).
 * Returns the new document and the nodes the ops touched; throws before
 * returning anything otherwise, so the caller can swap in the result
 * knowing it is valid. The input document is never modified.
 *
 * @throws {Error} Throws if an op is rejected or the result is invalid
 */
export function apply_ops_from_outside(
	schema: DocumentSchema,
	doc: Document,
	ops: readonly DocumentOperation[]
): { doc: Document; affected: AffectedNodes } {
	const result = apply_checked_ops(schema, doc, ops);
	validate_ops_result(schema, doc, result.doc, result.affected);
	return result;
}

/**
 * Adjusts ranges for replacing `delete_count` items at `start` with
 * `insert_length` new ones: the deletion first, then the insertion.
 */
export function adjust_ranges_for_splice(
	ranges: Attachment[],
	start: number,
	delete_count: number,
	insert_length: number
): { ranges: Attachment[]; removed_node_ids: NodeId[] } {
	const deleted =
		delete_count > 0
			? adjust_ranges_for_deletion(ranges, start, start + delete_count)
			: { ranges, removed_node_ids: [] };
	return {
		ranges: adjust_ranges_for_insertion(deleted.ranges, start, insert_length),
		removed_node_ids: deleted.removed_node_ids
	};
}

/**
 * The text value after replacing `delete_count` grapheme clusters at
 * `start` with `text`, and the attachment node ids whose ranges collapsed.
 * The one rule for how a splice moves marks and annotations, used for
 * forward and inverse splice ops alike. With `prior_ranges` (a lossy
 * inverse), the ranges are taken as given. The input is never mutated.
 *
 * Offsets count grapheme clusters, so the result is only exact when no
 * cluster merges across the splice edges; Transaction.splice checks that
 * before it records a splice op.
 */
export function splice_text(
	value: Text,
	start: number,
	delete_count: number,
	text: string,
	prior_ranges?: { marks: Text['marks']; annotations: Text['annotations'] }
): { value: Text; removed_node_ids: NodeId[] } {
	const content =
		char_slice(value.content, 0, start) + text + char_slice(value.content, start + delete_count);
	if (prior_ranges) {
		return {
			value: { ...value, content, ...prior_ranges },
			removed_node_ids: []
		};
	}
	const insert_length = get_char_length(text);
	const marks = adjust_ranges_for_splice(value.marks, start, delete_count, insert_length);
	const annotations = adjust_ranges_for_splice(
		value.annotations,
		start,
		delete_count,
		insert_length
	);
	return {
		value: { ...value, content, marks: marks.ranges, annotations: annotations.ranges },
		removed_node_ids: [...marks.removed_node_ids, ...annotations.removed_node_ids]
	};
}

/**
 * A splice measured in UTF-16 code units, for edits where grapheme
 * clusters merge across the splice edges (a combining mark, a Thai or
 * Indic vowel sign, LF after CR, a regional indicator next to a flag).
 * Ranges are adjusted in code units and mapped back to grapheme offsets of
 * the new content: a merged cluster belongs to the range that holds its
 * first code unit. Returns the new value, the attachment node ids whose
 * ranges collapsed and the grapheme offset right after the inserted text.
 */
export function splice_text_by_code_units(
	value: Text,
	start: number,
	delete_count: number,
	text: string
): { value: Text; removed_node_ids: NodeId[]; end_offset: number } {
	const previous = value.content;
	const unit_start = char_to_utf16_offset(previous, start);
	const unit_end = char_to_utf16_offset(previous, start + delete_count);
	const content = previous.slice(0, unit_start) + text + previous.slice(unit_end);
	const removed_node_ids: NodeId[] = [];
	const adjust = <T extends Attachment>(ranges: T[]): T[] => {
		const in_units = ranges.map((range) => ({
			...range,
			start_offset: char_to_utf16_offset(previous, range.start_offset),
			end_offset: char_to_utf16_offset(previous, range.end_offset)
		}));
		const deleted = adjust_ranges_for_deletion(in_units, unit_start, unit_end);
		removed_node_ids.push(...deleted.removed_node_ids);
		const next: T[] = [];
		for (const range of adjust_ranges_for_insertion(deleted.ranges, unit_start, text.length)) {
			const start_offset = utf16_to_char_offset_up(content, range.start_offset);
			const end_offset = utf16_to_char_offset_up(content, range.end_offset);
			if (start_offset >= end_offset) removed_node_ids.push(range.node_id);
			else next.push({ start_offset, end_offset, node_id: range.node_id } as T);
		}
		return next;
	};
	return {
		value: {
			...value,
			content,
			marks: adjust(value.marks),
			annotations: adjust(value.annotations)
		},
		removed_node_ids,
		end_offset: utf16_to_char_offset_up(content, unit_start + text.length)
	};
}

/** Counts how many times a node is referenced in the document. */
export function count_references(schema: DocumentSchema, doc: Document, node_id: NodeId): number {
	let count = 0;
	for (const node of Object.values(doc.nodes)) {
		for_each_reference(schema, node, (id) => {
			if (id === node_id) count++;
		});
	}
	return count;
}

// Separates the parts of a mount key. A control character: neither a name nor
// a property name can contain it.
const MOUNT_SEPARATOR = '\u0000';

/**
 * The key of a mount in the copy map (`build_copy_numbers`): the node `id`
 * referenced at `ordinal` in `property` of the node named `holder_name`. The
 * holder's name, not its id: X under B and X under B__1 are two mounts.
 */
export function mount_key(
	holder_name: string,
	property: string,
	id: NodeId,
	ordinal: number
): string {
	return `${holder_name}${MOUNT_SEPARATOR}${property}${MOUNT_SEPARATOR}${id}${MOUNT_SEPARATOR}${ordinal}`;
}

/** The id of the holder a mount key names. */
export function mount_holder_id(key: string): NodeId {
	return copy_id(key.slice(0, key.indexOf(MOUNT_SEPARATOR)));
}

/**
 * The copy numbers of a document: a depth-first walk from the document root,
 * following every reference in `for_each_reference` order. The k-th visit of
 * a node id is its copy k, named `<id>__<k>` (`copy_name`), so the first
 * copy in reading order keeps the bare id, HTML's own rule for a duplicated
 * id. A copy's number follows its holder's copy: X under B and X under B__1
 * are two mounts, and both count. The map holds an entry per mount whose
 * number is not zero, keyed by `mount_key`; a missing entry is a bare id.
 *
 * A reference back to a node the walk is inside of cannot be rendered; it is
 * skipped with a warning.
 */
export function build_copy_numbers(schema: DocumentSchema, doc: Document): Map<string, number> {
	const copies = new Map<string, number>();
	const visits = new Map<NodeId, number>();
	const stack = new Set<NodeId>();
	const walk = (id: NodeId, name: string): void => {
		const node = doc.nodes[id];
		if (!node) return;
		stack.add(id);
		let current_property = '';
		const ordinals = new Map<NodeId, number>();
		for_each_reference(schema, node, (ref_id, property) => {
			if (property !== current_property) {
				current_property = property;
				ordinals.clear();
			}
			const ordinal = ordinals.get(ref_id) ?? 0;
			ordinals.set(ref_id, ordinal + 1);
			if (stack.has(ref_id)) {
				console.warn(
					`[svedit] Node "${id}" references "${ref_id}" in "${property}", and "${ref_id}" contains "${id}": a cycle, which cannot be rendered. The reference is skipped.`
				);
				return;
			}
			const copy = visits.get(ref_id) ?? 0;
			visits.set(ref_id, copy + 1);
			if (copy > 0) copies.set(mount_key(name, property, ref_id, ordinal), copy);
			walk(ref_id, copy_name(ref_id, copy));
		});
		stack.delete(id);
	};
	walk(doc.document_id, doc.document_id);
	return copies;
}

/** Reference counts for every referenced node, in one document scan. */
export function build_reference_counts(schema: DocumentSchema, doc: Document): Map<NodeId, number> {
	const counts = new Map<NodeId, number>();
	for (const node of Object.values(doc.nodes)) {
		for_each_reference(schema, node, (id) => counts.set(id, (counts.get(id) ?? 0) + 1));
	}
	return counts;
}

/** Ids of the nodes that reference any of the target nodes. */
export function get_referencing_node_ids(
	schema: DocumentSchema,
	doc: Document,
	target_node_ids: Iterable<NodeId>
): NodeId[] {
	const targets = new Set(target_node_ids);
	if (targets.size === 0) return [];
	const result: NodeId[] = [];
	for (const node of Object.values(doc.nodes)) {
		let references = false;
		for_each_reference(schema, node, (id) => {
			references ||= targets.has(id);
		});
		if (references) result.push(node.id);
	}
	return result;
}

/** Only property-less marks can switch their type. */
export function can_switch_mark_type(
	schema: DocumentSchema,
	from_type: string,
	to_type: string
): boolean {
	const is_plain_mark = (type: string) =>
		schema[type]?.kind === 'mark' && Object.keys(schema[type].properties ?? {}).length === 0;
	return is_plain_mark(from_type) && is_plain_mark(to_type);
}

/**
 * A mark or annotation enriched with its index in the attachment array and
 * the resolved payload node.
 */
export type SelectedAttachment = Attachment & { index: number; node: DocumentNode };

/**
 * Marks or annotations of `value` touched by a text or node selection.
 * Ranges must strictly intersect the selection: adjacent boundaries do not
 * count, and a collapsed caret must lie strictly inside a range.
 */
export function get_selected_attachments(
	value: { marks?: Attachment[]; annotations?: Attachment[] } | undefined,
	selection: Selection | null | undefined,
	key: 'marks' | 'annotations',
	lookup: NodeLookup
): SelectedAttachment[] {
	if (selection?.type !== 'text' && selection?.type !== 'node') return [];
	const { start_offset, end_offset } = get_selection_range(selection)!;
	const selected: SelectedAttachment[] = [];
	(value?.[key] ?? []).forEach((attachment, index) => {
		if (attachment.start_offset < end_offset && attachment.end_offset > start_offset) {
			// Attachments always reference existing nodes (see validate_node)
			selected.push({ ...attachment, index, node: lookup(attachment.node_id)! });
		}
	});
	return selected;
}

/** Node types represented in the selected attachments. */
export function get_selected_range_types(selected: SelectedAttachment[]): Set<string> {
	return new Set(selected.map(({ node }) => node?.type).filter(Boolean));
}

/**
 * Validates a selection against a document (through a Session or Transaction).
 *
 * @throws {Error} Throws if the selection is invalid
 */
export function validate_selection(
	selection: Selection | null | undefined,
	target: {
		// eslint-disable-next-line @typescript-eslint/no-explicit-any
		get: (path: DocumentPath) => any;
		inspect: (path: DocumentPath) => Inspection;
	}
): void {
	if (!selection) return;
	const { type } = selection;
	if (type !== 'node' && type !== 'text' && type !== 'property') {
		throw new Error(`Invalid selection type: ${type}`);
	}
	if (type === 'property') {
		if (!target.inspect(selection.path)) {
			throw new Error(`Property selection path not found: ${serialize_path(selection.path)}`);
		}
		return;
	}
	const value = target.get(selection.path);
	let max_offset: number;
	if (type === 'node') {
		if (!value || !Array.isArray(value.nodes))
			throw new Error('Node selection path must point to a node_array');
		max_offset = value.nodes.length;
	} else {
		if (!value || typeof value.content !== 'string')
			throw new Error('Text selection path must point to text');
		max_offset = get_char_length(value.content);
	}
	const label = type === 'node' ? 'Node' : 'Text';
	for (const key of ['anchor_offset', 'focus_offset'] as const) {
		if (selection[key] < 0 || selection[key] > max_offset) {
			throw new Error(
				`${label} selection ${key} (${selection[key]}) is out of bounds. Max is ${max_offset}.`
			);
		}
	}
}
