import { Suspense, useState } from 'react';
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import type { DocumentPath } from '../../lib/types.js';

/** What the story waits for before it shows its node array again. */
export const gate: { pending: Promise<void> | null } = { pending: null };

function Gate() {
	if (gate.pending) throw gate.pending;
	return null;
}

/** A node component whose node array renders beside a sibling that suspends. */
export default function SuspendingStory({ path }: { path: DocumentPath }) {
	const [open, set_open] = useState(true);
	return (
		<Node path={path}>
			<button className="toggle" contentEditable={false} onClick={() => set_open(!open)}>
				Toggle
			</button>
			<Suspense fallback={null}>
				{open && <NodeArrayProperty className="buttons" path={[...path, 'buttons']} />}
				{open && <Gate />}
			</Suspense>
		</Node>
	);
}
