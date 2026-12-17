import { useSvedit } from './hooks.js';
import { shallow_equal, useSnapshot } from './reactive.js';
import { property_anchor_name } from '@svedit/core';
import type { CSSProperties } from 'react';
import './NodeSelectionMarkers.css';

/**
 * Renders the selection frames for node and property selections, anchored
 * to the selected elements with CSS anchor positioning.
 */
export default function NodeSelectionMarkers() {
	const { property_anchor, canvas_focused, registry } = useSvedit((context) => {
		const selection = context.session.selection;
		return {
			property_anchor:
				selection?.type === 'property'
					? property_anchor_name(context.session, selection.path)
					: null,
			canvas_focused: context.canvas_focused,
			registry: context.visibility_registry
		};
	}, shallow_equal);
	// Names of the selected nodes that carry their anchor name: the ones near the
	// viewport and the two ends (see the visibility registry's selection_frames)
	const frames = useSnapshot([registry.frames_store], () => registry.selection_frames);
	const unfocused = canvas_focused ? '' : ' unfocused';

	return (
		<>
			{property_anchor && (
				<div
					className={`selected-property-overlay${unfocused}`}
					style={{ positionAnchor: property_anchor } as CSSProperties}
				></div>
			)}
			{frames.map((name) => (
				<div
					key={name}
					className={`selected-node-overlay${unfocused}`}
					style={{ positionAnchor: `--n-${name}` } as CSSProperties}
				></div>
			))}
		</>
	);
}
