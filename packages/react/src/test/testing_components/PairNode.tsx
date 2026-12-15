import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import type { DocumentPath } from '../../lib/types.js';

/** A node with two node arrays, see the pair fixture. */
export default function PairNode({ path }: { path: DocumentPath }) {
	return (
		<Node path={path}>
			<NodeArrayProperty className="buttons" path={[...path, 'first']} />
			<NodeArrayProperty className="buttons" path={[...path, 'second']} />
		</Node>
	);
}
