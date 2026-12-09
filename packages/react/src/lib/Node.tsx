import { useContext } from 'react';
import { serialize_path } from '@svedit/core';
import { useAttach } from './attach.js';
import { NodeArrayMetaContext, useSveditContext } from './context.js';
import { useSvedit } from './hooks.js';
import { shallow_equal } from './reactive.js';
import { anchor_style, class_names } from './react_utils.js';
import type { NodeArrayAttachmentContext, NodeProps, SveditRenderContext } from './types.js';
import './Node.css';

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
	const path_str = serialize_path(path);
	const node_array_meta = useContext(NodeArrayMetaContext);

	const { node, is_first, is_last, range_classes, selected } = useSvedit((context) => {
		const node = context.session.get(path);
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
		return { node, is_first, is_last, range_classes, selected };
	}, shallow_equal);

	const ref = useAttach(path_str, svedit.visibility_registry.track_node(path_str));
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const Tag = tag as any;

	return (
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
			style={anchor_style(`--${path_str}`, style)}
		>
			{children}
		</Tag>
	);
}
