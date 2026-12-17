import { node_key_of, useNode, useSvedit } from '@svedit/react';
import type { MarkComponentProps } from '@svedit/react';
import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';
import './Code.css';

export default function Code({ path, content }: MarkComponentProps) {
	const node = useNode<Nodes['code']>(path);
	const name = useSvedit((context) => node_key_of(context.session, path));
	return (
		<code id={name} data-node-id={node.id} className="mark-code">
			{content}
		</code>
	);
}
