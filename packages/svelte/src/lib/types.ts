import type Session from './Session.svelte.js';
import type { NodeArrayState, VisibilityRegistryApi } from './node_visibility.svelte.js';
import type { Component, Snippet } from 'svelte';
import type {
	DocumentNode,
	DocumentPath,
	DocumentSchema,
	DomIndex,
	EditorContext,
	NodeArrayAttachmentContext,
	NodeId,
	NodeSelection
} from '@svedit/core';

// Everything framework-independent (schemas, documents, selections, session
// config, ...) comes from @svedit/core. This module adds the Svelte component
// props and the editor and render contexts.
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
 * Props for the CustomProperty component
 */
export type CustomPropertyProps = {
	/** The full path to the property */
	path: DocumentPath;
	/** Optional custom HTML tag */
	tag?: string;
	/** The `class` attribute on the content element */
	class?: string;
	/** The content of the custom property (e.g. an image) */
	children: Snippet;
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
 * Props for the Node component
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
	/** The type-specific content of the node */
	children: Snippet;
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
export type SveditContext<S extends DocumentSchema = DocumentSchema> = EditorContext<S> & {
	session: Session<S>;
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
	length: number;
	/** The path of the node array */
	path: DocumentPath;
	/** The id of the node array (see `array_id_of`), which names its anchors */
	array_id: string;
	/** The name the placeholder of the empty node array is anchored by */
	placeholder_key: string;
	/** Whether the node array carries its anchor name */
	anchored: boolean;
	/** The node selection in the node array, if any */
	node_selection: NodeSelection | null;
	/**
	 * Whether the node array is active: the innermost one the selection is
	 * in, the nearest enclosing one across its axis, or a top-level one while
	 * no array holds the selection
	 */
	active: boolean;
	/** Whether the node array holds its schema's max_items, so its gaps offer no insertion point */
	full: boolean;
	/** Whether marks or annotations cover nodes of the node array */
	has_ranges: boolean;
	/** The gap component */
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	NodeGap: Component<any>;
	/** Neighbors, ends and visibility of the items, by key */
	items: NodeArrayState;
	mark_for: (node_index: number) => NodeArrayAttachmentContext | null;
	annotations_for: (node_index: number) => NodeArrayAttachmentContext[];
};

/** Internal context of a node array item, for its node and gap. */
export type NodeItemContext = {
	/** The node's name (see `node_key_of`), unique in the document */
	key: string;
	node: DocumentNode;
	index: number;
	path: DocumentPath;
};

/** Internal context of a node for its properties. */
export type NodeRenderContext = {
	/** Whether the node carries its anchor name (its properties follow it) */
	anchored: boolean;
	id: NodeId;
	/** The node's name (see `node_key_of`), which names its anchors and those of its properties */
	key: string;
	path: DocumentPath;
};
