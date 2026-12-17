import { node_key_of, useNode, useSvedit } from '@svedit/react';
import type { MarkComponentProps } from '@svedit/react';
import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';
import './Highlight.css';

export default function Highlight({ path, content }: MarkComponentProps) {
	const node = useNode<Nodes['highlight']>(path);
	const name = useSvedit((context) => node_key_of(context.session, path));
	return (
		<mark id={name} data-node-id={node.id} className="mark-highlight">
			{content}
		</mark>
	);
}
