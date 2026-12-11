<script>
	import Svedit from '../../lib/Svedit.svelte';
	import Layout from '../../routes/components/Layout.svelte';

	// The editor inside a fixed-height scroller, as when it is embedded in a
	// scrolling pane of a larger page
	let { session, height = 300, scroll_padding_bottom = 0 } = $props();
</script>

<div
	class="test-scroller"
	style:height="{height}px"
	style:overflow="auto"
	style:scroll-padding-bottom="{scroll_padding_bottom}px"
>
	<Layout>
		<Svedit {session} editable={true} path={[session.doc.document_id]} />
	</Layout>
</div>
