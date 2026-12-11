import { useContext } from 'react';
import { serialize_path } from '@svedit/core';
import { NodeAnchorContext } from './context.js';
import { useOwnerAnchored } from './node_visibility.js';
import { anchor_style } from './react_utils.js';
import type { CustomPropertyProps } from './types.js';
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
	const path_str = serialize_path(path);
	// Carries its anchor name along with its node
	const anchored = useOwnerAnchored(useContext(NodeAnchorContext));
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	const Tag = tag as any;
	return (
		<Tag
			{...rest}
			className={className}
			data-type="property"
			data-path={path_str}
			style={anchored ? anchor_style(`--${path_str}`, style) : style}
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
