import { node_key_of, useNode, useSvedit } from '@svedit/react';
import type { MarkComponentProps } from '@svedit/react';
import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';

export default function Strong({ path, content }: MarkComponentProps) {
	const node = useNode<Nodes['strong']>(path);
	const name = useSvedit((context) => node_key_of(context.session, path));
	return (
		<strong id={name} data-node-id={node.id}>
			{content}
		</strong>
	);
}
