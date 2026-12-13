/**
 * Node component for every node type of the nesting fixture
 * (demo-shared, nesting_fixture.ts), and the stage it is rendered on.
 */
import type { CSSProperties } from 'react';
import '@svedit/demo-shared/src/nesting_fixture.css';
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import Svedit from '../../lib/Svedit.js';
import TextProperty from '../../lib/TextProperty.js';
import { useNode } from '../../lib/hooks.js';
import Layout from '../../routes/components/Layout.js';
import type { Session } from '@svedit/core';
import type { DocumentPath } from '../../lib/types.js';

export default function NestingFixture({ path }: { path: DocumentPath }) {
	const node = useNode<{ type: string; columns?: number }>(path);
	switch (node.type) {
		case 'nf_page':
			return (
				<Node path={path}>
					<NodeArrayProperty className="nf-body" path={[...path, 'body']} />
				</Node>
			);
		case 'nf_text':
			return (
				<Node path={path}>
					<TextProperty tag="p" className="nf-text-content" path={[...path, 'content']} />
				</Node>
			);
		case 'nf_section':
			return (
				<Node path={path} className="nf-section">
					<NodeArrayProperty className="nf-section-children" path={[...path, 'children']} />
				</Node>
			);
		case 'nf_table':
			return (
				<Node path={path}>
					<NodeArrayProperty className="nf-rows" path={[...path, 'rows']} />
				</Node>
			);
		case 'nf_row':
			return (
				<Node path={path}>
					<NodeArrayProperty className="nf-cells" path={[...path, 'cells']} />
				</Node>
			);
		case 'nf_cell':
			return (
				<Node path={path} className="nf-cell">
					<TextProperty className="nf-cell-content" path={[...path, 'content']} />
				</Node>
			);
		case 'nf_wrap':
			return (
				<Node path={path}>
					<NodeArrayProperty
						className="nf-wrap"
						path={[...path, 'tiles']}
						style={{ '--nf-columns': node.columns ?? 3 } as CSSProperties}
					/>
				</Node>
			);
		case 'nf_tile':
			return (
				<Node path={path} className="nf-tile">
					<TextProperty className="nf-tile-content" path={[...path, 'content']} />
				</Node>
			);
		case 'nf_deck':
			return (
				<Node path={path}>
					<NodeArrayProperty className="nf-deck" path={[...path, 'cards']} />
				</Node>
			);
		case 'nf_card':
			return (
				<Node path={path} className="nf-card" data-select="node">
					<TextProperty className="nf-card-title" path={[...path, 'title']} />
				</Node>
			);
		case 'nf_list':
			return (
				<Node path={path}>
					<NodeArrayProperty className="nf-list" path={[...path, 'items']} />
				</Node>
			);
		case 'nf_item':
			return (
				<Node path={path} className="nf-item">
					<TextProperty className="nf-item-question" path={[...path, 'question']} />
					<NodeArrayProperty className="nf-item-answer" path={[...path, 'answer']} />
				</Node>
			);
		default:
			return null;
	}
}

/** The editor on the fixture's fixed stage, inside the app's global layout. */
export function NestingStage({ session }: { session: Session<any> }) {
	return (
		<Layout>
			<div className="nf-stage">
				<Svedit session={session} editable={true} path={[session.doc.document_id]} />
			</div>
		</Layout>
	);
}
