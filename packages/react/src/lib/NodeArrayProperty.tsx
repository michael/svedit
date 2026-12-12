/* eslint-disable react-hooks/refs -- the element cache is read and replaced during render on purpose:
   it memoizes child elements across renders so unchanged siblings bail out of reconciliation. */
import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import UnknownNode from './UnknownNode.js';
import { serialize_path, calculate_fragment_ranges, fits_cardinality } from '@svedit/core';
import DefaultNodeGap from './NodeGap.js';
import DefaultNodeGapMarkers from './NodeGapMarkers.js';
import { useAttach } from './attach.js';
import { NodeAnchorContext, NodeArrayMetaContext, useSveditContext } from './context.js';
import { useSvedit } from './hooks.js';
import { EMPTY_KEY, NodeArrayState, pin_scope_of, useOwnerAnchored } from './node_visibility.js';
import { Store, shallow_equal, useSnapshot } from './reactive.js';
import { anchor_style, class_names } from './react_utils.js';
import type { CSSProperties, ReactElement, ReactNode } from 'react';
import type { DocumentPath, Session, Subscribable } from '@svedit/core';
import type {
	AnyComponent,
	NodeArray,
	NodeArrayAttachmentContext,
	NodeArrayFragment,
	NodeArrayPropertyProps,
	NodeId,
	Attachment,
	Mark,
	NodeArrayRenderContext,
	SveditRenderContext
} from './types.js';
import './NodeArrayProperty.css';

const NO_STORES: Subscribable[] = [];
const EMPTY_PATH: DocumentPath = [];

/** Compares the owner's pin and path by content, see useSnapshot */
function owner_equal(
	a: { owner_pin: string | undefined; owner_path: DocumentPath },
	b: { owner_pin: string | undefined; owner_path: DocumentPath }
): boolean {
	return (
		a.owner_pin === b.owner_pin && serialize_path(a.owner_path) === serialize_path(b.owner_path)
	);
}

function get_fragments(session: Session, node_ids: NodeId[], marks: Mark[]): NodeArrayFragment[] {
	const ranges = calculate_fragment_ranges(node_ids.length, marks);
	const fragments: NodeArrayFragment[] = [];

	for (const range of ranges) {
		const nodes_slice = node_ids.slice(range.start_offset, range.end_offset);

		if (range.type === 'mark') {
			// Mark ranges always carry the mark's node id
			const node = session.get(range.node_id!);
			fragments.push({
				type: 'mark',
				node,
				nodes: nodes_slice,
				start_index: range.start_offset,
				mark_index: range.mark_index!
			});
		} else if (range.type === 'content') {
			fragments.push({
				type: 'nodes',
				nodes: nodes_slice,
				start_index: range.start_offset
			});
		}
	}
	return fragments;
}

function get_range_context(
	session: Session,
	range: Attachment,
	index: number,
	node_index: number
): NodeArrayAttachmentContext {
	const node = session.get(range.node_id);
	const is_start = node_index === range.start_offset;
	const is_end = node_index === range.end_offset - 1;

	return {
		...range,
		index,
		node,
		is_start,
		is_middle: !is_start && !is_end,
		is_end
	};
}

function get_covering_ranges(
	session: Session,
	ranges: Attachment[],
	node_index: number
): NodeArrayAttachmentContext[] {
	return ranges
		.map((range, index) => ({ range, index }))
		.filter(({ range }) => range.start_offset <= node_index && node_index < range.end_offset)
		.map(({ range, index }) => get_range_context(session, range, index, node_index));
}

function attachment_context_equal(
	a: NodeArrayAttachmentContext | null,
	b: NodeArrayAttachmentContext | null
): boolean {
	if (a === b) return true;
	if (!a || !b) return false;
	return (
		a.start_offset === b.start_offset &&
		a.end_offset === b.end_offset &&
		a.node_id === b.node_id &&
		a.index === b.index &&
		a.node === b.node &&
		a.is_start === b.is_start &&
		a.is_middle === b.is_middle &&
		a.is_end === b.is_end
	);
}

function attachment_contexts_equal(
	a: NodeArrayAttachmentContext[],
	b: NodeArrayAttachmentContext[]
): boolean {
	if (a.length !== b.length) return false;
	return a.every((context, index) => attachment_context_equal(context, b[index]));
}

/**
 * The item keys of a node array: id and occurrence, so repeated references
 * keep stable keys. Built in one pass, since counting the earlier
 * occurrences for every item is quadratic in the array length.
 */
export function item_keys(node_ids: readonly NodeId[]): string[] {
	const occurrences = new Map<NodeId, number>();
	return node_ids.map((id) => {
		const occurrence = occurrences.get(id) ?? 0;
		occurrences.set(id, occurrence + 1);
		return `${id}:${occurrence}`;
	});
}

type ChildInputs = {
	Component: AnyComponent;
	path_str: string;
	mark: NodeArrayAttachmentContext | null;
	annotations: NodeArrayAttachmentContext[];
};

type GapInputs = {
	Component: AnyComponent;
	path_str: string;
	offset: number;
	count: number;
	full: boolean;
	is_selection_endpoint: boolean;
};

type ElementCache = {
	nodes: Map<string, { inputs: ChildInputs; element: ReactElement }>;
	gaps: Map<string, { inputs: GapInputs; element: ReactElement }>;
};

/**
 * Renders a node_array property: the child nodes interleaved with node
 * gaps, mark wrappers around marked runs, and the gap markers.
 *
 * Child elements are cached per key and reused as long as their inputs
 * (path, component, mark and annotation context) are unchanged. React
 * skips reconciling a subtree whose element is referentially identical,
 * so a change in one node leaves its siblings untouched — the React
 * equivalent of Svelte's and Vue's fine-grained updates.
 */
export default function NodeArrayProperty({
	path,
	tag = 'div',
	className,
	style,
	...rest
}: NodeArrayPropertyProps) {
	const svedit = useSveditContext() as SveditRenderContext;
	const registry = svedit.visibility_registry;
	// Pre-joined once per path change; reused by data-path and by every
	// NodeGap's should_position_gap call to avoid N+1 joins per render.
	const path_str = serialize_path(path);
	const owner = useContext(NodeAnchorContext);
	// The array carries its anchor name along with its owning node, and so
	// do its first two nodes
	const anchored = useOwnerAnchored(owner);
	// The visibility state of the items, registered by item key
	const [items] = useState(() => new NodeArrayState());

	const {
		session,
		value,
		is_focused,
		full,
		at_min,
		anchor_offset,
		focus_offset,
		editable,
		config
	} = useSvedit((context) => {
		const session = context.session;
		const value: NodeArray = session.get(path);
		// Child node types participate in the snapshot so an in-place type
		// change (which leaves the node array value untouched) still swaps
		// the rendered component.
		let types = '';
		for (const id of value.nodes) types += `${session.get(id)?.type ?? ''},`;
		for (const mark of value.marks) types += `${session.get(mark.node_id)?.type ?? ''},`;
		// Mirrors the TextProperty pattern: a `focused` class follows
		// the model selection. Used by the CSS rule in NodeArrayProperty.css
		// to hide the empty-array NodeGap while the caret is in the
		// placeholder, so its <br> isn't a second arrow-key stop (issue #260).
		// Read through the owning node's focus cell, so caret moves elsewhere
		// don't re-run this selector for every array.
		const selection = session.selection_at(path);
		const node_selection = selection?.type === 'node' ? selection : null;
		// Cardinality from the schema (min_items / max_items). A full array
		// has no room for another node, so its gaps and markers offer no
		// insertion point; at-min lets consumers style an array that can't
		// lose a node.
		const definition = session.inspect(path);
		const length = value.nodes.length;
		return {
			session,
			value,
			types,
			is_focused: !!node_selection,
			full: !fits_cardinality(definition, length + 1, length),
			at_min: !fits_cardinality(definition, length - 1, length),
			// The gaps holding the endpoints of a node selection in this array
			// are never culled (#372). Derived here once for all gaps, as
			// plain offsets, so the snapshot stays shallow-comparable.
			anchor_offset: node_selection?.anchor_offset ?? null,
			focus_offset: node_selection?.focus_offset ?? null,
			editable: context.editable,
			config: session.config
		};
	}, shallow_equal);

	const NodeGap: AnyComponent = config.system_components?.node_gap ?? DefaultNodeGap;
	const NodeGapMarkers: AnyComponent =
		config.system_components?.node_gap_markers ?? DefaultNodeGapMarkers;
	const node_ids: NodeId[] = value.nodes;
	const marks: Mark[] = value.marks;
	const annotations: Attachment[] = value.annotations;
	const count = node_ids.length;
	const keys = useMemo(() => item_keys(node_ids), [node_ids]);
	// Identifies the items for pinning, see pin_scope_of. It continues the
	// owning node's pin key, so the owner's index shifts don't reach it.
	const { owner_pin, owner_path } = useSnapshot(
		owner ? [owner.store] : NO_STORES,
		() => ({ owner_pin: owner?.pin, owner_path: owner?.path ?? EMPTY_PATH }),
		owner_equal
	);
	const owned =
		owner_pin !== undefined &&
		path.length > owner_path.length &&
		owner_path.every((segment, index) => path[index] === segment);
	const pin_scope = pin_scope_of(
		path,
		(lookup_path) => session.get(lookup_path),
		owned ? { pin: owner_pin, path: owner_path } : undefined
	);
	// The keys and pin scope the child nodes read, kept current during
	// render, so children rendering in the same pass read them; the store
	// notifies the others after the commit.
	const [published] = useState(() => ({ keys, pin_scope, store: new Store() }));
	/* eslint-disable react-hooks/immutability -- the published object is mutable by design, see above */
	published.keys = keys;
	published.pin_scope = pin_scope;
	/* eslint-enable react-hooks/immutability */
	const notified = useRef({ keys, pin_scope });
	useLayoutEffect(() => {
		if (notified.current.keys === keys && notified.current.pin_scope === pin_scope) return;
		notified.current = { keys, pin_scope };
		published.store.notify();
	}, [published, keys, pin_scope]);

	// Publish the committed keys and path, which moves the near state of the
	// gaps along when the array's path shifts
	useLayoutEffect(() => {
		registry.update_array(items, path_str, keys);
	}, [registry, items, path_str, keys]);
	useLayoutEffect(() => () => registry.release_array(items), [registry, items]);

	// Lets Node self-serve the marks and annotations covering a child, so
	// node wrappers can carry range classes without every node component
	// having to thread the `mark`/`annotations` props through. The object
	// is stable; its members read the live node array value.
	const node_array_meta = useMemo<NodeArrayRenderContext>(() => {
		const current = () => session.get(path) as NodeArray;
		return {
			path_str,
			items,
			get keys() {
				return published.keys;
			},
			get pin_scope() {
				return published.pin_scope;
			},
			store: published.store,
			get length() {
				return current().nodes.length;
			},
			mark_for(node_index: number) {
				// The single mark wrapping this node, or null. Mark exclusivity
				// guarantees at most one. Annotations never wrap and are exposed
				// via `annotations` instead.
				return get_covering_ranges(session, current().marks, node_index)[0] ?? null;
			},
			annotations_for(node_index: number) {
				return get_covering_ranges(session, current().annotations, node_index);
			}
		};
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [session, path_str, items, published]);

	const cache = useRef<ElementCache>({ nodes: new Map(), gaps: new Map() });
	const next_cache: ElementCache = { nodes: new Map(), gaps: new Map() };

	function is_endpoint(offset: number): boolean {
		return offset === anchor_offset || offset === focus_offset;
	}

	function gap_element(key: string, offset: number, empty = false): ReactElement {
		const is_selection_endpoint = is_endpoint(offset);
		const inputs: GapInputs = {
			Component: NodeGap,
			path_str,
			offset,
			count,
			full,
			is_selection_endpoint
		};
		const cached = cache.current.gaps.get(key);
		const element =
			cached && shallow_equal(cached.inputs, inputs) ? (
				cached.element
			) : (
				<NodeGap
					key={key}
					array_path={path}
					offset={offset}
					count={count}
					empty={empty}
					full={full}
					is_selection_endpoint={is_selection_endpoint}
				/>
			);
		next_cache.gaps.set(key, { inputs, element });
		return element;
	}

	function node_element(
		key: string,
		Component: AnyComponent,
		index: number,
		mark: NodeArrayAttachmentContext | null,
		node_annotations: NodeArrayAttachmentContext[]
	): ReactElement {
		const child_path_str = `${path_str}__${index}`;
		const inputs: ChildInputs = {
			Component,
			path_str: child_path_str,
			mark,
			annotations: node_annotations
		};
		const cached = cache.current.nodes.get(key);
		const reusable =
			cached &&
			cached.inputs.Component === Component &&
			cached.inputs.path_str === child_path_str &&
			attachment_context_equal(cached.inputs.mark, mark) &&
			attachment_contexts_equal(cached.inputs.annotations, node_annotations);
		const element = reusable ? (
			cached.element
		) : (
			<Component key={key} path={[...path, index]} mark={mark} annotations={node_annotations} />
		);
		next_cache.nodes.set(key, { inputs, element });
		return element;
	}

	function render_nodes(nodes_slice: NodeId[], start_index: number): ReactNode[] {
		const children: ReactNode[] = [];
		nodes_slice.forEach((id, slice_index) => {
			const index = start_index + slice_index;
			const node = session.get(id);
			const mark = get_covering_ranges(session, marks, index)[0] ?? null;
			const node_annotations = get_covering_ranges(session, annotations, index);
			const key = keys[index];
			// The gap before a node is keyed with the node, so it stays with
			// the node across reorders.
			children.push(gap_element(`gap:${key}`, index));
			const Component: AnyComponent = config.node_components[node.type] ?? UnknownNode;
			children.push(node_element(key, Component, index, mark, node_annotations));
		});
		return children;
	}

	const placeholder_path = serialize_path([...path, 0]);
	const placeholder_ref = useAttach('placeholder', registry.track_node(items, EMPTY_KEY));
	const array_ref = useAttach('array', registry.track_array(items));

	const children: ReactNode[] = [];

	// The array's flow box, which the row gaps and markers read their flow
	// direction and reference gap from (see NodeArrayProperty.css). The
	// first child, so it is laid out before every box that anchors to it.
	// Never empty: Chrome treats an empty non-editable element as a caret
	// stop.
	if (editable && anchored) {
		const flow_style: Record<string, string> = {
			anchorName: `--flow-${path_str}`,
			'--_array': `--${path_str}`,
			'--_f': count ? `--${serialize_path([...path, 0])}` : `--${path_str}`
		};
		if (count >= 2) flow_style['--_s'] = `--${serialize_path([...path, 1])}`;
		children.push(
			<div
				key="array-flow"
				className={class_names('svedit-array-flow', count >= 2 && 'pair')}
				aria-hidden="true"
				contentEditable={false}
				style={flow_style as CSSProperties}
			>
				<span></span>
			</div>
		);
	}

	if (count === 0 && editable) {
		children.push(
			<div
				key="empty-node-placeholder"
				ref={placeholder_ref}
				className="empty-node-placeholder"
				data-path={placeholder_path}
				data-type="node"
				style={anchor_style(`--${placeholder_path}`)}
			>
				<NodeGap
					array_path={path}
					offset={0}
					count={0}
					empty={true}
					full={full}
					is_selection_endpoint={is_endpoint(0)}
				/>
			</div>
		);
	}

	get_fragments(session, node_ids, marks).forEach((fragment, fragment_index) => {
		if (fragment.type === 'nodes') {
			children.push(...render_nodes(fragment.nodes, fragment.start_index));
		} else if (fragment.type === 'mark') {
			const MarkComponent: AnyComponent | undefined = config.node_components[fragment.node.type];
			if (MarkComponent) {
				children.push(
					<MarkComponent
						key={`fragment:${fragment_index}`}
						path={[...path, 'marks', fragment.mark_index, 'node_id']}
					>
						{render_nodes(fragment.nodes, fragment.start_index)}
					</MarkComponent>
				);
			} else {
				children.push(...render_nodes(fragment.nodes, fragment.start_index));
			}
		}
	});

	if (count > 0) {
		children.push(gap_element('gap:last', count));
	}
	if (editable && NodeGapMarkers) {
		children.push(<NodeGapMarkers key="gap-markers" path={path} count={count} full={full} />);
	}

	cache.current = next_cache;

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const Tag = tag as any;
	// We use the anchor of node_array in Overlays.tsx to position the last insertion point in a horizontal layout based on the right edge of the container
	return (
		<NodeArrayMetaContext.Provider value={node_array_meta}>
			<Tag
				{...rest}
				ref={array_ref}
				className={class_names(
					className,
					is_focused && 'focused',
					full && 'is-full',
					at_min && 'at-min'
				)}
				data-type="node_array"
				data-path={path_str}
				style={anchored ? anchor_style(`--${path_str}`, style) : style}
			>
				{children}
			</Tag>
		</NodeArrayMetaContext.Provider>
	);
}
