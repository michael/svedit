/**
 * Node component for every node type of the gap_extent fixture: a table
 * whose rows are row-flow arrays of cells, cells holding a nested column of
 * texts, and tabs whose reference box is moved to their head.
 */
import Node from '../../lib/Node.js';
import NodeArrayProperty from '../../lib/NodeArrayProperty.js';
import TextProperty from '../../lib/TextProperty.js';
import { useNode } from '../../lib/hooks.js';
import type { DocumentPath } from '../../lib/types.js';

const STYLES = `
.xt-body {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 40px;
	padding: 40px 30px;
}
/* The table names itself, and each row of cells spans its column gaps across it */
.xt-table {
	anchor-name: --xt-table;
	padding: 12px;
}
.xt-rows {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 20px;
}
.xt-cells {
	--row: 1;
	--node-caret-extent: --xt-table;
	display: flex;
	flex-direction: row;
	gap: 24px;
}
.xt-cell {
	width: 120px;
}
.xt-cell-content {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 16px;
}
/* A tab keeps the box name, its head takes the reference box */
.xt-tab {
	anchor-name: var(--node-box);
}
.xt-tab > .xt-tab-head {
	anchor-name: var(--node-anchor);
	margin-left: 60px;
	width: 150px;
}
.xt-tab-panel {
	height: 30px;
}
`;

// The fixture's styles, once per page
if (!document.getElementById('xt-styles')) {
	const style = document.createElement('style');
	style.id = 'xt-styles';
	style.textContent = STYLES;
	document.head.append(style);
}

export default function ExtentTable({ path }: { path: DocumentPath }) {
	const type = useNode<{ type: string }>(path).type;
	switch (type) {
		case 'xt_document':
			return (
				<Node path={path}>
					<NodeArrayProperty className="xt-body" path={[...path, 'body']} />
				</Node>
			);
		case 'xt_table':
			return (
				<Node path={path}>
					<div className="xt-table">
						<NodeArrayProperty className="xt-rows" path={[...path, 'rows']} />
					</div>
				</Node>
			);
		case 'xt_row':
			return (
				<Node path={path}>
					<NodeArrayProperty className="xt-cells" path={[...path, 'cells']} />
				</Node>
			);
		case 'xt_cell':
			return (
				<Node path={path} className="xt-cell">
					<NodeArrayProperty className="xt-cell-content" path={[...path, 'content']} />
				</Node>
			);
		case 'xt_text':
			return (
				<Node path={path}>
					<TextProperty path={[...path, 'content']} />
				</Node>
			);
		case 'xt_tab':
			return (
				<Node path={path} className="xt-tab">
					<div className="xt-tab-head">
						<TextProperty path={[...path, 'title']} />
					</div>
					<div className="xt-tab-panel"></div>
				</Node>
			);
		default:
			return null;
	}
}
