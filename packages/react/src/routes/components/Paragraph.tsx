import { Node, TextProperty } from '@svedit/react';
import type { NodeComponentProps } from '@svedit/react';
import './Paragraph.css';

// No wrapper around the text property, to keep the number of DOM nodes to a
// minimum. The node carries the padding and the paragraph the measure, so
// the padding stays outside the text property's box, which the toolbar and
// the popovers anchor to (the headings get the same box from their wrapper).
export default function Paragraph({ path }: NodeComponentProps) {
	return (
		<Node path={path} className="paragraph-block">
			<TextProperty
				tag="p"
				className="paragraph-text body"
				path={[...path, 'content']}
				placeholder="Paragraph"
			/>
		</Node>
	);
}
