/**
 * Node component for every node type of the reveal fixture (demo-shared,
 * reveal_fixture.ts).
 */
import type { CSSProperties } from 'react';
import '@svedit/demo-shared/src/reveal_fixture.css';
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import TextProperty from '../../lib/TextProperty.js';
import { useNode, useSvedit } from '../../lib/hooks.js';
import type { DocumentPath } from '../../lib/types.js';

export default function RevealFixture({ path }: { path: DocumentPath }) {
	const node = useNode<{ type: string; items?: { nodes: string[] } }>(path);
	// A tab's group is the tabs node it sits in
	const group = useSvedit((context) =>
		node.type === 'rv_tab' ? (context.session.get(path.slice(0, -2)).id as string) : ''
	);
	const index = Number(path.at(-1)) || 0;
	switch (node.type) {
		case 'rv_page':
			return (
				<Node path={path}>
					<NodeArrayProperty className="rv-body" path={[...path, 'body']} />
				</Node>
			);
		case 'rv_text':
			return (
				<Node path={path}>
					<TextProperty tag="p" className="rv-text-content" path={[...path, 'content']} />
				</Node>
			);
		case 'rv_tabs':
			return (
				<Node path={path}>
					<NodeArrayProperty
						className="rv-tabs"
						path={[...path, 'items']}
						style={{ '--tab-count': node.items?.nodes.length ?? 0 } as CSSProperties}
					/>
				</Node>
			);
		case 'rv_tab':
			return (
				<Node
					path={path}
					tag="details"
					name={`rv-tabs-${group}`}
					open={index === 0}
					className="rv-tab"
					style={{ '--tab-col': index + 1 } as CSSProperties}
				>
					<summary className="rv-tab-head">
						<div>
							<TextProperty className="rv-tab-label" path={[...path, 'label']} />
						</div>
					</summary>
					<div className="rv-tab-panel">
						<NodeArrayProperty className="rv-tab-content" path={[...path, 'content']} />
					</div>
				</Node>
			);
		case 'rv_accordion':
			return (
				<Node path={path}>
					<NodeArrayProperty className="rv-accordion" path={[...path, 'items']} />
				</Node>
			);
		case 'rv_item':
			return (
				<Node path={path} tag="details" className="rv-item">
					<summary className="rv-item-question">
						<div>
							<TextProperty className="rv-item-q" path={[...path, 'question']} />
						</div>
					</summary>
					<div className="rv-item-answer">
						<NodeArrayProperty className="rv-item-content" path={[...path, 'answer']} />
					</div>
				</Node>
			);
		default:
			return null;
	}
}
