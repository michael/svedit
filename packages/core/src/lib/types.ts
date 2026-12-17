import type Session from './Session.js';

// ===== SELECTION TYPE DEFINITIONS =====

/**
 * A unique node identifier.
 *
 * Node ids must be valid Svedit path string segments: they must start with
 * a letter or underscore, contain only letters, numbers, underscores, or
 * dashes, must not contain `__` and must not end with an underscore.
 */
export type NodeId = string;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DynamicRecord = Record<string, any>;
export type SessionConfig = DynamicRecord & {
	html_paste?: import('./html_paste.js').HtmlPasteConfig;
	mark_html_exporters?: Record<string, import('./html_export.js').MarkHtmlExporter>;
	view_classes?: boolean;
	visibility_culling?: boolean;
	/**
	 * Extra classes for a node gap marker, for example to style the gaps at
	 * the boundaries of a range differently. Called for every rendered marker
	 * with the node array's path and the gap's offset (0..count). Session
	 * state it reads keeps the classes current.
	 */
	node_gap_class?: (path: DocumentPath, offset: number, session: Session) => string | undefined;
	/**
	 * In `vite dev`, an editor whose session has edits holds code updates and
	 * reloads (stylesheets still apply) and shows a Reload button instead.
	 * Defaults to true; false lets every update through.
	 */
	hold_dev_reloads?: boolean;
	/**
	 * The node type Enter creates after a node of each listed type, for
	 * example `{ heading: 'paragraph', list_item: 'list_item' }`. A type
	 * mapped to itself continues: Enter in an empty one turns it into the
	 * array's default type, and so does Backspace at its start. Bind
	 * `NextOnEnterCommand` first for Enter. A key may also name a field,
	 * `'accordion_item.question': 'answer'`: at the end of that field Enter
	 * moves on to the other field of the same node, and from the empty
	 * last line of an array entered that way on to the owner's next node.
	 * On the empty last line of an
	 * array inside a listed node (an answer's last paragraph), Enter moves
	 * the line out after that node, whatever the line's type. Everywhere
	 * else, types not listed keep the keymap's other Enter commands. Only
	 * text counts as content: an empty continuing node loses its other
	 * values (an image) when it turns into the default type.
	 */
	next_on_enter?: Record<string, string>;
};
export type CommandRegistry = DynamicRecord;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type DocumentOperation = [string, ...any[]];

/**
 * Array of IDs, property names (strings), or indexes (integers) that identify a node or property in the document.
 * String segments must follow the same path segment rules as NodeId.
 */
export type DocumentPath = Array<string | number>;

/**
 * Text selection within a text property
 */
export type TextSelection = {
	type: 'text';
	path: DocumentPath;
	anchor_offset: number;
	focus_offset: number;
};

/**
 * Node selection within a node array
 */
export type NodeSelection = {
	type: 'node';
	path: DocumentPath;
	anchor_offset: number;
	focus_offset: number;
};

/**
 * Property selection within a node
 */
export type PropertySelection = {
	type: 'property';
	path: DocumentPath;
};

/**
 * Union type for all possible selection types
 */
export type Selection = TextSelection | NodeSelection | PropertySelection;

/**
 * Represents only the range (no direction and payload) of a NodeSelection or TextSelection
 */
export type SelectionRange = {
	start_offset: number;
	end_offset: number;
};

// ===== SCHEMA TYPE DEFINITIONS =====

/**
 * Basic scalar types supported by the schema system.
 */
export type ScalarType = 'string' | 'number' | 'boolean' | 'integer' | 'datetime';

/**
 * Array types for collections of scalar values.
 */
export type ArrayType = 'string_array' | 'number_array' | 'boolean_array' | 'integer_array';

/**
 * Special types for rich content.
 */
export type RichType = 'text';

/**
 * Node reference types for linking to other nodes.
 */
export type ReferenceType = 'node' | 'node_array';

/**
 * All primitive types that can be used in property definitions.
 */
export type PrimitiveType = ScalarType | ArrayType | RichType;

/**
 * All possible property types in schemas.
 */
export type PropertyType = PrimitiveType | ReferenceType;

// ===== SCHEMA-DERIVED NODE TYPES =====

/**
 * Maps a schema property definition to the runtime value type it stores.
 */
export type PropertyValue<P extends PropertyDefinition> = P extends {
	type: 'string';
	values: readonly (infer Value extends string)[];
}
	? Value
	: P extends { type: 'string' }
		? string
		: P extends { type: 'number' }
			? number
			: P extends { type: 'integer' }
				? number
				: P extends { type: 'boolean' }
					? boolean
					: P extends { type: 'datetime' }
						? string
						: P extends { type: 'string_array' }
							? string[]
							: P extends { type: 'number_array' }
								? number[]
								: P extends { type: 'integer_array' }
									? number[]
									: P extends { type: 'boolean_array' }
										? boolean[]
										: P extends { type: 'text' }
											? Text
											: P extends { type: 'node' }
												? NodeId
												: P extends { type: 'node_array' }
													? NodeArray
													: never;

/**
 * The runtime shape of a node of a specific type, derived from the schema.
 *
 * Falls back to the untyped DocumentNode when the schema is not a concrete
 * schema literal (e.g. the DocumentSchema default of Session).
 */
export type NodeOfType<S extends DocumentSchema, T extends keyof S> = string extends keyof S
	? DocumentNode
	: {
			id: NodeId;
			type: T;
		} & {
			[K in keyof S[T]['properties']]: PropertyValue<S[T]['properties'][K]>;
		};

/**
 * Discriminated union of all node types in a schema. Narrow with
 * `node.type === '...'` to get exact property types.
 *
 * Falls back to the untyped DocumentNode when the schema is not a concrete
 * schema literal (e.g. the DocumentSchema default of Session).
 */
export type AnyNode<S extends DocumentSchema> = string extends keyof S
	? DocumentNode
	: {
			[T in keyof S]: NodeOfType<S, T>;
		}[keyof S];

/**
 * Convenience map from node type name to its runtime node shape,
 * e.g. `NodeMap<typeof document_schema>['story']`.
 */
export type NodeMap<S extends DocumentSchema> = {
	[T in keyof S]: NodeOfType<S, T>;
};

/**
 * Assert that a node is of the given type. Narrows the static type and
 * checks at runtime — for call sites that know what they expect.
 */
/**
 * A property that stores text with optional marks and annotations and required allow_newlines setting.
 */
export type TextProperty = {
	type: 'text';
	mark_types?: string[];
	annotation_types?: string[];
	allow_newlines: boolean;
};

/**
 * A property that stores a string value.
 */
export type StringProperty = {
	type: 'string';
	default?: string;
	values?: readonly string[];
};

/**
 * A property that stores a number value.
 */
export type NumberProperty = {
	type: 'number';
	default?: number;
};

/**
 * A property that stores a boolean value.
 */
export type BooleanProperty = {
	type: 'boolean';
	default?: boolean;
};

/**
 * A property that stores an integer value.
 */
export type IntegerProperty = {
	type: 'integer';
	default?: number;
	min?: number;
	max?: number;
};

/**
 * A property that stores a datetime value.
 */
export type DatetimeProperty = {
	type: 'datetime';
	default?: string;
};

/**
 * A property that stores an array of strings.
 */
export type StringArrayProperty = {
	type: 'string_array';
	default?: string[];
};

/**
 * A property that stores an array of numbers.
 */
export type NumberArrayProperty = {
	type: 'number_array';
	default?: number[];
};

/**
 * A property that stores an array of booleans.
 */
export type BooleanArrayProperty = {
	type: 'boolean_array';
	default?: boolean[];
};

/**
 * A property that stores an array of integers.
 */
export type IntegerArrayProperty = {
	type: 'integer_array';
	default?: number[];
};

/**
 * A property that stores a primitive value (excluding text).
 */
export type PrimitiveProperty =
	| StringProperty
	| NumberProperty
	| BooleanProperty
	| IntegerProperty
	| DatetimeProperty
	| StringArrayProperty
	| NumberArrayProperty
	| BooleanArrayProperty
	| IntegerArrayProperty;

/**
 * A property that stores a reference to a single node.
 */
export type NodeProperty = {
	type: 'node';
	node_types: string[];
	default_node_type?: string;
};

/**
 * A property that stores an array of node references.
 */
export type NodeArrayProperty = {
	type: 'node_array';
	node_types: string[];
	mark_types?: string[];
	annotation_types?: string[];
	default_node_type?: string;
};

/**
 * Union type for all possible property definitions.
 */
export type PropertyDefinition =
	PrimitiveProperty | TextProperty | NodeProperty | NodeArrayProperty;

/**
 * Node kind values for different types of content nodes
 */
export type NodeKind = 'document' | 'block' | 'text' | 'mark' | 'annotation';

/**
 * Schema for text nodes - must have a content property of type text.
 * Use define_document_schema to also check that content is the only text property.
 */
export type TextNodeSchema = {
	kind: 'text';
	properties: {
		content: TextProperty;
	} & Record<string, PropertyDefinition>;
};

export type TextPropertyNames<Properties> = {
	[PropertyName in keyof Properties]: Properties[PropertyName] extends { type: 'text' }
		? PropertyName
		: never;
}[keyof Properties];

export type TextNodeSchemaError<Message extends string> = {
	[SchemaError in `Svedit schema error: ${Message}`]: never;
};

export type TextNodeMissingContentError =
	TextNodeSchemaError<'Text node schemas must define a "content" property of type text.'>;

export type TextNodeExtraTextPropertyError<ExtraProperty extends string> =
	TextNodeSchemaError<`Text node schemas must not define text property "${ExtraProperty}". Use "content" as the only text property.`>;

export type ValidateTextNodeSchema<Schema> = Schema extends {
	kind: 'text';
	properties: infer Properties;
}
	? string extends keyof Properties
		? Schema
		: Properties extends { content: TextProperty }
			? Exclude<TextPropertyNames<Properties>, 'content'> extends infer ExtraProperties
				? [ExtraProperties] extends [never]
					? Schema
					: TextNodeExtraTextPropertyError<Extract<ExtraProperties, string>>
				: never
			: TextNodeMissingContentError
	: Schema;

export type ValidateDocumentSchema<Schema extends Record<string, NodeSchema>> = {
	[NodeType in keyof Schema]: ValidateTextNodeSchema<Schema[NodeType]>;
};

/**
 * Schema for non-text nodes
 */
export type NonTextNodeSchema = {
	kind: 'document' | 'block' | 'mark' | 'annotation';
	properties: Record<string, PropertyDefinition>;
};

/**
 * A node schema defines the structure of a specific node type.
 * Contains a kind and properties object that maps property names to their definitions.
 */
export type NodeSchema = TextNodeSchema | NonTextNodeSchema;

/**
 * A document schema defines all node types available in a document.
 * Maps node type names to their schemas.
 */
export type DocumentSchema = Record<string, NodeSchema>;

/**
 * A node in the document.
 * Must have id and type properties, with other properties defined by the schema.
 */
export type DocumentNode = {
	id: string;
	type: string;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	[key: string]: any;
};

export type Inspection = {
	kind: 'property' | 'node';
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	[key: string]: any;
};

/**
 * The document format - an object with document_id and nodes.
 * The nodes object maps node IDs to their node data.
 */
export type Document = {
	document_id: string;
	nodes: {
		[key: string]: DocumentNode;
	};
};

/**
 * What the naming helpers read (`node_key_at`, `node_key_of`, `array_id_of`,
 * `node_anchor_name`, `property_anchor_name`, `array_anchor_name`): a
 * Session, which keeps the copy numbers of shared nodes.
 */
export type NameSource = {
	get(path: DocumentPath): unknown;
	/** Whether any node is referenced more than once. While false every name is a bare id. */
	readonly shares_nodes: boolean;
	/** The copy number of the mount of `id` at `ordinal` in `property` of the node named `holder_name`. */
	copy_number(holder_name: string, property: string, id: NodeId, ordinal: number): number;
};

/** Converts a document node to HTML, with access to recursive exporters. */
export type NodeHtmlExporter<S extends DocumentSchema = DocumentSchema> = (
	node: DocumentNode,
	session: Session<S>,
	html_exporters: Record<string, NodeHtmlExporter<S>>
) => string;

/**
 * Context an editor component provides to commands: the session plus the
 * state of the editing canvas.
 */
export type EditorContext<S extends DocumentSchema = DocumentSchema> = {
	session: Session<S>;
	editable: boolean;
	is_composing: boolean;
	canvas_el: HTMLElement | undefined;
	canvas_focused: boolean;
	focus_canvas: () => void;
	/**
	 * The path of the node, node array, text or custom property an element is
	 * or lies inside, null outside the editor's content. No element carries
	 * its path; it is computed when asked.
	 */
	path_of: (element: Element | null | undefined) => DocumentPath | null;
	/**
	 * The element rendering the node, node array, text or custom property at
	 * a path, null while nothing renders it.
	 */
	element_at: (path: DocumentPath) => HTMLElement | null;
};

/**
 * A range with an attached payload node, used for both marks and annotations.
 */
export type Attachment = {
	start_offset: number;
	end_offset: number;
	node_id: NodeId;
};

/**
 * A content-level range (e.g. strong, emphasis, link, section).
 * Marks are mutually exclusive within a property and render in-place.
 */
export type Mark = Attachment;

/**
 * A metadata/overlay range (e.g. comment, marker).
 * Annotations may overlap and are data-only.
 */
export type Annotation = Attachment;

/**
 * Represents text content with marks and annotations.
 */
export type Text = {
	content: string;
	marks: Array<Mark>;
	annotations: Array<Annotation>;
};

/**
 * Represents a node array with nodes, marks and annotations.
 */
export type NodeArray = {
	nodes: Array<NodeId>;
	marks: Array<Mark>;
	annotations: Array<Annotation>;
};

/**
 * Attachment context passed to a node rendered inside a node array.
 * It is the flattened mark or annotation attachment, enriched with the resolved
 * payload node, its index in the parent attachment array, and this child node's
 * position in the attachment range.
 */
export type NodeArrayAttachmentContext = {
	start_offset: number;
	end_offset: number;
	node_id: NodeId;
	index: number;
	node: DocumentNode;
	is_start: boolean;
	is_middle: boolean;
	is_end: boolean;
};

/**
 * Represents a selection highlight fragment for unmarked text selections
 */
export type SelectionHighlightFragment = {
	type: 'selection_highlight';
	content: string;
};

/**
 * Represents a mark fragment in text content
 */
export type MarkFragment = {
	type: 'mark';
	/** NodeId that has mark type and details */
	node: DocumentNode;
	/** The text content of the mark */
	content: string;
	/** Index of the mark in the original array */
	mark_index: number;
};

/**
 * Represents a fragment of text content
 */
export type Fragment = string | MarkFragment | SelectionHighlightFragment;

/**
 * Represents a node array fragment for plain nodes
 */
export type NodeArrayPlainFragment = {
	type: 'nodes';
	nodes: Array<NodeId>;
	start_index: number;
};

/**
 * Represents a mark fragment in node array content
 */
export type NodeArrayMarkFragment = {
	type: 'mark';
	/** NodeId that has mark type and details */
	node: DocumentNode;
	/** The nodes wrapped by the mark */
	nodes: Array<NodeId>;
	/** Start index in the original nodes array */
	start_index: number;
	/** Index of the mark in the original array */
	mark_index: number;
};

/**
 * Represents a fragment of node array content
 */
export type NodeArrayFragment = NodeArrayPlainFragment | NodeArrayMarkFragment;

/**
 * Props passed to the consumer's `system_components.node_gap_tools`
 * component. It renders inside the active node gap marker (the one carrying
 * the caret), so it inherits the `--row` orientation variable and
 * appears/disappears together with the caret. The marker has
 * pointer-events: none — interactive tools must set pointer-events: auto.
 */
export type NodeGapToolsProps = {
	/** The full path to the node_array the gap belongs to */
	path: DocumentPath;
	/** The insertion offset of the gap (0..count) */
	offset: number;
	/** True for the gap before the first node */
	is_first: boolean;
	/** True for the gap after the last node */
	is_last: boolean;
};

// ===== History and change events =====

/**
 * One undo step in `session.history`. Entries are never mutated: a batched
 * apply replaces the newest entry with a merged copy. Treat them as
 * read-only, also when they are handed out by `on_history_spill`.
 */
export type HistoryEntry = {
	/** The ops of the step, in application order */
	ops: DocumentOperation[];
	/** inverse_ops[i] reverts ops[i]; apply them in reverse order to undo the step */
	inverse_ops: DocumentOperation[];
	selection_before: Selection | null;
	selection_after: Selection | null;
};

/**
 * A committed document change, as delivered to `session.on_change`
 * listeners. Read-only: the arrays and op values are shared with the history.
 */
export type DocumentChange = {
	/** The ops applied to the document, in application order */
	readonly ops: readonly DocumentOperation[];
	/** inverse_ops[i] reverts ops[i]; apply them in reverse order to revert the change */
	readonly inverse_ops: readonly DocumentOperation[];
	/** 'transaction', 'undo', 'redo', or an origin named by the host */
	readonly origin: 'transaction' | 'undo' | 'redo' | (string & {});
};

/** The optional fourth argument of the Session constructor. */
export type SessionOptions = {
	/** The initial selection */
	selection?: Selection | null;
	/** The tracker a framework binding installs (see `Tracker`) */
	tracker?: import('./reactive.js').Tracker;
	/**
	 * The most history entries kept for undo: a positive integer, or
	 * Infinity (the default). Older entries are removed and handed to
	 * `on_history_spill`.
	 */
	history_limit?: number;
	/**
	 * Receives the entries removed by `history_limit`, oldest first. Called
	 * after the apply that removed them has finished.
	 */
	on_history_spill?: (entries: HistoryEntry[]) => void;
};

/**
 * A text edit as recorded by `tr.splice`, `insert_text` and text
 * deletions: replace `delete_count` grapheme clusters at `start` of a text
 * property with `text`; marks and annotations move by the same rules as
 * typing. A lossy inverse (a deletion dropped or cut a range) carries the
 * previous ranges as a sixth element, which are restored as given.
 */
export type SpliceOperation =
	| ['splice', [NodeId, string], number, number, string]
	| [
			'splice',
			[NodeId, string],
			number,
			number,
			string,
			{ marks: Mark[]; annotations: Annotation[] }
	  ];
