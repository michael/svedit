import { useState } from 'react';
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import type { DocumentPath } from '../../lib/types.js';

/** A node component that takes its node array out of the page and puts it back. */
export default function TogglingStory({ path }: { path: DocumentPath }) {
	const [open, set_open] = useState(true);
	return (
		<Node path={path}>
			<button className="toggle" contentEditable={false} onClick={() => set_open(!open)}>
				Toggle
			</button>
			{open && <NodeArrayProperty className="buttons" path={[...path, 'buttons']} />}
		</Node>
	);
}
