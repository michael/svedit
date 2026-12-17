import { node_key_of, useNode, useSvedit } from '@svedit/react';
import type { MarkComponentProps } from '@svedit/react';
import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';

export default function Emphasis({ path, content }: MarkComponentProps) {
	const node = useNode<Nodes['emphasis']>(path);
	const name = useSvedit((context) => node_key_of(context.session, path));
	return (
		<em id={name} data-node-id={node.id}>
			{content}
		</em>
	);
}
