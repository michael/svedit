import type Session from './Session.js';
import type { NodeArrayState, VisibilityRegistryApi } from './node_visibility.js';
import type {
	DocumentPath,
	DocumentSchema,
	DomIndex,
	NodeArrayAttachmentContext,
	NodeId,
	NodeSelection
} from '@svedit/core';

// Everything framework-independent (schemas, documents, selections, session
// config, ...) comes from the @svedit/core package. This module adds the Vue
// component props and the editor context.
export type * from '@svedit/core';

/**
 * Props for the TextProperty component
 */
export type TextPropertyProps = {
	/** The full path to the property */
	path: DocumentPath;
	/** Optional custom HTML tag */
	tag?: string;
	/** The `class` attribute on the content element */
	class?: string;
	/** A placeholder to be rendered for empty content */
	placeholder?: string;
	/** Rest props to spread onto the rendered element (e.g. href, target, etc.) */
	[key: string]: unknown;
};

/**
 * Props for the CustomProperty component.
 * The content of the custom property (e.g. an image) is passed via the default slot.
 */
export type CustomPropertyProps = {
	/** The full path to the property */
	path: DocumentPath;
	/** Optional custom HTML tag */
	tag?: string;
	/** The `class` attribute on the content element */
	class?: string;
	/** Rest props to spread onto the rendered element */
	[key: string]: unknown;
};

/**
 * Props for the NodeArray component
 */
export type NodeArrayPropertyProps = {
	/** The full path to the property */
	path: DocumentPath;
	/** Optional custom HTML tag */
	tag?: string;
	/** The `class` attribute on the container element */
	class?: string;
	/** Rest props to spread onto the rendered element (e.g. href, target, etc.) */
	[key: string]: unknown;
};

/**
 * Props for the Node component.
 * The type-specific content of the node is passed via the default slot.
 */
export type NodeProps = {
	/** The full path to the node */
	path: DocumentPath;
	/** The single node-array mark wrapping this node, if any */
	mark?: NodeArrayAttachmentContext | null;
	/** All node-array annotations covering this node */
	annotations?: Array<NodeArrayAttachmentContext>;
	/** Optional custom HTML tag */
	tag?: string;
	/** Optional string of CSS classes */
	class?: string;
	/** Rest props to spread onto the rendered element (e.g. href, target, etc.) */
	[key: string]: unknown;
};

/**
 * Props for the Svedit component
 */
export type SveditProps<S extends DocumentSchema = DocumentSchema> = {
	/** The schema-typed session instance */
	session: Session<S>;
	/** Determines wether the document should be editable or read-only. */
	editable?: boolean;
	/** The path to the root element (e.g. ['page_1']) */
	path: DocumentPath;
	/** The `class` attribute on the canvas element */
	class?: string;
	/** The `autocapitalize` attribute on the canvas element */
	autocapitalize?: 'on' | 'off';
	/** The `spellcheck` attribute on the canvas element */
	spellcheck?: 'true' | 'false';
};

/**
 * Context provided by the Svedit component to commands and descendant components.
 */
export type SveditContext<S extends DocumentSchema = DocumentSchema> = {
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
	visibility_registry?: VisibilityRegistryApi;
	/**
	 * Maps the editor's elements to paths and back. A custom gap or marker
	 * registers its element here (`register_gap`, `register_marker`).
	 */
	dom_index: DomIndex;
};

/** Internal descendant context after Svedit's visibility registry is installed. */
export type SveditRenderContext<S extends DocumentSchema = DocumentSchema> = SveditContext<S> & {
	visibility_registry: VisibilityRegistryApi;
};

/** Internal context shared by a node array and its rendered child nodes. */
export type NodeArrayRenderContext = {
	/** The registry state of the node array, see node_visibility.ts */
	items: NodeArrayState;
	/** The item key (the node's name, see `node_key_of`) of the node at an index */
	item_key: (node_index: number) => string | undefined;
	/** The id of the node at an index */
	item_id: (node_index: number) => NodeId | undefined;
	/** The item keys, in order (reactive: read them only where a change of any must be seen) */
	keys: readonly string[];
	/** The path of the node array */
	path: DocumentPath;
	/** The id of the node array (see `array_id_of`), which names its anchors */
	array_id: string;
	/** The name the placeholder of the empty node array is anchored by */
	placeholder_key: string;
	/** The indexes of the items near the viewport (reactive per index) */
	near: Set<number>;
	/** Whether the node array carries its anchor name (its owning node does) */
	anchored: boolean;
	/** The node selection in the node array, if any */
	node_selection: NodeSelection | null;
	/**
	 * Whether the node array is active: the innermost one the selection is
	 * in, the nearest enclosing one across its axis, or a top-level one while
	 * no array holds the selection
	 */
	active: boolean;
	/** Whether a node selection endpoint lies at an offset (reactive per gap, kept by the key of the item after it) */
	is_endpoint: (offset: number) => boolean;
	/** Whether the node at an index is the last one (reactive per index) */
	is_last: (node_index: number) => boolean;
	/** The mark and annotation classes of the node at an index (reactive per index) */
	range_classes: (node_index: number) => string;
};

/** Internal context a node provides to its properties and node arrays. */
export type NodeAnchorContext = {
	/** Whether the node carries its anchor name, which its properties follow */
	anchored: boolean;
	/** The node's id, see rooted_path */
	id: NodeId | undefined;
	/** The node's name (see `node_key_of`), which names its anchors and those of its properties */
	key: string;
	/** The node's path */
	path: DocumentPath;
};
