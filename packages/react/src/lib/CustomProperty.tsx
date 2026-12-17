import { useContext } from 'react';
import { useAttach, useLatest } from './attach.js';
import { NodeAnchorContext, useSveditContext } from './context.js';
import { useOwnerAnchored, useOwnerName } from './node_visibility.js';
import { anchor_style } from './react_utils.js';
import type { CustomPropertyProps, SveditRenderContext } from './types.js';
import './CustomProperty.css';

/**
 * Wraps a non-text property (e.g. an image) and gives it a selectable
 * caret position. The property's content is passed as children.
 */
export default function CustomProperty({
	path,
	tag = 'div',
	className,
	style,
	children,
	...rest
}: CustomPropertyProps) {
	const svedit = useSveditContext() as SveditRenderContext;
	const owner = useContext(NodeAnchorContext);
	// Carries its anchor name along with its node
	const anchored = useOwnerAnchored(owner);
	// Named after its node, so its anchor and registration hold when the path shifts
	const owner_name = useOwnerName(svedit, path, owner);
	const property = String(path[path.length - 1]);
	const anchor_name = `--p-${owner_name}__${property}`;
	const latest_path = useLatest(path);
	const ref = useAttach(
		anchor_name,
		(el) =>
			svedit.dom_index.register_property(
				el,
				'property',
				owner_name,
				property,
				() => latest_path.current
			),
		rest.ref
	);
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const Tag = tag as any;
	return (
		<Tag
			{...rest}
			ref={ref}
			className={className}
			data-type="property"
			style={anchored ? anchor_style(anchor_name, style) : style}
		>
			<div className="property-selectable">
				<div className="svedit-selectable">
					<br />
				</div>
			</div>
			{children}
		</Tag>
	);
}
