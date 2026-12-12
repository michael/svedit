import { useSvedit } from './hooks.js';
import { shallow_equal, useSnapshot } from './reactive.js';
import { serialize_path } from '@svedit/core';
import type { CSSProperties } from 'react';
import './NodeSelectionMarkers.css';

/**
 * Renders the selection frames for node and property selections, anchored
 * to the selected elements with CSS anchor positioning.
 */
export default function NodeSelectionMarkers() {
	const { selection, canvas_focused, registry } = useSvedit(
		(context) => ({
			selection: context.session.selection,
			canvas_focused: context.canvas_focused,
			registry: context.visibility_registry
		}),
		shallow_equal
	);
	// Anchor names of the selected nodes that are named: the ones near the
	// viewport and the two ends (see the visibility registry's selection_frames)
	const frames = useSnapshot([registry.frames_store], () => registry.selection_frames);
	const unfocused = canvas_focused ? '' : ' unfocused';

	return (
		<>
			{selection?.type === 'property' && (
				<div
					className={`selected-property-overlay${unfocused}`}
					style={{ positionAnchor: `--${serialize_path(selection.path)}` } as CSSProperties}
				></div>
			)}
			{frames.map((name) => (
				<div
					key={name}
					className={`selected-node-overlay${unfocused}`}
					style={{ positionAnchor: `--${name}` } as CSSProperties}
				></div>
			))}
		</>
	);
}
