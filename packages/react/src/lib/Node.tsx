import { useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import { PATH_SEPARATOR, selection_holds, serialize_path } from '@svedit/core';
import { useAttach } from './attach.js';
import { NodeAnchorContext, NodeArrayMetaContext, useSveditContext } from './context.js';
import { useSvedit } from './hooks.js';
import { keyed_source, pin_key } from './node_visibility.js';
import { Store, shallow_equal, useSnapshot } from './reactive.js';
import { class_names } from './react_utils.js';
import type {
	NodeArrayAttachmentContext,
	NodeProps,
	NodeRenderContext,
	Subscribable,
	SveditRenderContext
} from './types.js';
import './Node.css';

const NO_SOURCES: Subscribable[] = [];

/**
 * The node's anchor names, applied by the rule in Node.css: --node-anchor
 * is the reference box gaps, markers and selection overlays position
 * against, --node-box an opt-in name for the node element. Inherited, so
 * a component can move the reference box to a descendant.
 */
function node_anchor_style(path_str: string, style?: CSSProperties): CSSProperties {
	return {
		'--node-anchor': `--${path_str}`,
		'--node-box': `--box-${path_str}`,
		...style
	} as CSSProperties;
}

/**
 * Wrapper element for a document node. The node's type-specific content
 * is passed as children.
 */
export default function Node({
	path,
	// `mark` and `annotations` are forwarded by NodeArrayProperty for node
	// components that want them; the wrapper derives its range classes from
	// the node-array context instead, so they are not read here.
	mark: _mark,
	annotations: _annotations,
	tag = 'div',
	className,
	style,
	children,
	...rest
}: NodeProps) {
	void _mark;
	void _annotations;
	const svedit = useSveditContext() as SveditRenderContext;
	const registry = svedit.visibility_registry;
	const path_str = serialize_path(path);
	const node_array_meta = useContext(NodeArrayMetaContext);
	const owner = useContext(NodeAnchorContext);

	// The node array item this node renders (passed its item's path), by its
	// item key, which stays put when the item's index shifts. Identified for
	// selection pins by its pin key, see pin_key.
	const last_segment = path.at(-1);
	const { key, pin } = useSnapshot(
		node_array_meta ? [node_array_meta.store] : NO_SOURCES,
		() => {
			if (
				!node_array_meta ||
				typeof last_segment !== 'number' ||
				path_str !== `${node_array_meta.path_str}${PATH_SEPARATOR}${last_segment}`
			) {
				return { key: undefined, pin: undefined };
			}
			const key: string | undefined = node_array_meta.keys[last_segment];
			return {
				key,
				pin: key === undefined ? undefined : pin_key(node_array_meta.pin_scope, key)
			};
		},
		shallow_equal
	);
	const items = key === undefined ? null : node_array_meta!.items;

	// Outside node arrays nodes always carry their anchor name, else while
	// near the viewport, pinned by the selection, or as one of the first two
	// nodes of an anchored array. Subscribed by item key and pin key, so
	// only the nodes whose own state changed re-render.
	const sources = useMemo(
		() =>
			items && key !== undefined
				? [keyed_source(items.store, key), keyed_source(registry.pins, pin!)]
				: NO_SOURCES,
		[items, key, pin, registry]
	);
	// Also marks the item that holds the selection at any depth, and the
	// items on either side of a node caret. One subscription for both, as a
	// node renders as a whole either way.
	const { anchored, item_state } = useSnapshot(
		owner ? [...sources, owner.store] : sources,
		() => ({
			anchored:
				!items ||
				key === undefined ||
				items.near.has(key) ||
				registry.is_pinned(pin!) ||
				((last_segment as number) < 2 && (owner?.anchored ?? true)),
			item_state:
				pin === undefined
					? null
					: registry.holds_selection(pin)
						? ('holds' as const)
						: registry.caret_side(pin)
		}),
		shallow_equal
	);

	// The properties and node arrays of this node carry their anchor names
	// along with it, and continue its pin key. Kept current during render, so
	// children rendering in the same pass read it; the store notifies the
	// others after the commit.
	const [anchor_context] = useState<NodeRenderContext>(() => ({
		anchored,
		pin,
		path,
		store: new Store()
	}));
	/* eslint-disable react-hooks/immutability -- the context object is mutable by design, see above */
	anchor_context.anchored = anchored;
	anchor_context.pin = pin;
	anchor_context.path = path;
	/* eslint-enable react-hooks/immutability */
	const notified = useRef({ anchored, pin, path_str });
	useLayoutEffect(() => {
		const last = notified.current;
		if (last.anchored === anchored && last.pin === pin && last.path_str === path_str) return;
		notified.current = { anchored, pin, path_str };
		anchor_context.store.notify();
	}, [anchor_context, anchored, pin, path_str]);

	const { node, is_first, is_last, range_classes, selected, holds_path } = useSvedit((context) => {
		const node = context.session.get(path);
		// The few nodes outside node arrays (the root, nodes of node
		// properties) check the selection path instead of a pin
		const holds_path = key === undefined && selection_holds(context.session.selection, path);
		const child_index = node_array_meta ? (path.at(-1) as number) : -1;
		// Marks the node inside a node selection, whose native highlight is
		// hidden. selection_at only re-evaluates while the selection is in the
		// node owning this node's array.
		const node_selection =
			child_index >= 0 ? context.session.selection_at(path.slice(0, -1)) : null;
		const selected =
			node_selection?.type === 'node' &&
			child_index >= Math.min(node_selection.anchor_offset, node_selection.focus_offset) &&
			child_index < Math.max(node_selection.anchor_offset, node_selection.focus_offset);
		const is_first = Boolean(node_array_meta && child_index === 0);
		const is_last = Boolean(node_array_meta && child_index === node_array_meta.length - 1);

		// Marks and annotations covering this node become classes automatically:
		// `mark-<type>`/`anno-<type>`, plus `-start`/`-end` variants on the run's
		// first/last covered node. This allows styling ranges (including
		// annotations, which never render wrapper components) with pure CSS. For
		// richer rendering, node components still receive the `mark` and
		// `annotations` props.
		let range_classes = '';
		if (child_index >= 0 && node_array_meta?.annotations_for) {
			const classes: string[] = [];
			const add_classes = (
				range: NodeArrayAttachmentContext | null | undefined,
				prefix: string
			) => {
				const range_type = range?.node?.type;
				if (!range_type) return;
				classes.push(`${prefix}-${range_type}`);
				if (range.is_start) classes.push(`${prefix}-${range_type}-start`);
				if (range.is_end) classes.push(`${prefix}-${range_type}-end`);
			};
			add_classes(node_array_meta.mark_for?.(child_index), 'mark');
			for (const annotation of node_array_meta.annotations_for(child_index)) {
				add_classes(annotation, 'anno');
			}
			range_classes = classes.join(' ');
		}
		return { node, is_first, is_last, range_classes, selected, holds_path };
	}, shallow_equal);

	// A selected node gets its selection frame while it is named
	useLayoutEffect(() => {
		if (!selected || !anchored) return;
		return registry.frame_selected(path_str);
	}, [registry, selected, anchored, path_str]);

	// Registered by item key, so index shifts don't register the node again
	const ref = useAttach(
		key === undefined ? `path:${path_str}` : `item:${key}`,
		registry.track_node(items, key ?? '')
	);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const Tag = tag as any;

	return (
		<NodeAnchorContext.Provider value={anchor_context}>
			<Tag
				{...rest}
				ref={ref}
				id={node.id}
				className={class_names(
					`node-${node.type}`,
					className,
					range_classes,
					is_first && 'first',
					is_last && 'last'
				)}
				data-node-id={node.id}
				data-path={path_str}
				data-type="node"
				data-selected={selected ? '' : undefined}
				data-holds-selection={holds_path || item_state === 'holds' ? '' : undefined}
				data-caret-before={item_state === 'before' ? '' : undefined}
				data-caret-after={item_state === 'after' ? '' : undefined}
				style={anchored ? node_anchor_style(path_str, style) : style}
			>
				{children}
			</Tag>
		</NodeAnchorContext.Provider>
	);
}
