/**
 * A page that shows one nav above and below its body, from the node
 * properties `header` and `footer`, and the nav it mounts twice.
 */
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import type { DocumentPath } from '../../lib/types.js';

export function Nav({ path }: { path: DocumentPath }) {
	return (
		<Node path={path} className="lab-nav">
			<NodeArrayProperty className="lab-nav-items" path={[...path, 'items']} />
		</Node>
	);
}

export default function NavPage({ path }: { path: DocumentPath }) {
	return (
		<Node path={path}>
			<div className="page">
				<Nav path={[...path, 'header']} />
				<NodeArrayProperty className="body-node-array" path={[...path, 'body']} />
				<Nav path={[...path, 'footer']} />
			</div>
		</Node>
	);
}
