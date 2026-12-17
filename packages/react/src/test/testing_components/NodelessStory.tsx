import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import type { DocumentPath } from '../../lib/types.js';

/** A node component without a Node: its node array sits right inside the item. */
export default function NodelessStory({ path }: { path: DocumentPath }) {
	return <NodeArrayProperty className="buttons" path={[...path, 'buttons']} />;
}
