import Svedit from '../../lib/Svedit.js';
import Layout from '../../routes/components/Layout.js';
import type { Session } from '@svedit/core';

// The editor inside a fixed-height scroller, as when it is embedded in a
// scrolling pane of a larger page
export default function SveditTestInScroller({
	session,
	height = 300,
	scroll_padding_bottom = 0
}: {
	session: Session<any>;
	height?: number;
	scroll_padding_bottom?: number;
}) {
	return (
		<div
			className="test-scroller"
			style={{ height, overflow: 'auto', scrollPaddingBottom: scroll_padding_bottom }}
		>
			<Layout>
				<Svedit session={session} editable={true} path={[session.doc.document_id]} />
			</Layout>
		</div>
	);
}
