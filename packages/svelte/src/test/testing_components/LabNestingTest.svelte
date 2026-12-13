<script>
	import Svedit from '../../lib/Svedit.svelte';
	import Layout from '../../routes/components/Layout.svelte';

	let { session } = $props();
</script>

<!-- The nesting lab's page: the app's global layout and the lab's fixed stage,
     so the flush stacks and the paragraphs between them lay out as they do at
     /lab/nesting. -->
<Layout>
	<div
		style="width: 560px; margin: 0; padding: 40px 24px; font-family: ui-monospace, 'SF Mono', Menlo, monospace;"
	>
		<Svedit {session} editable={true} path={[session.doc.document_id]} />
	</div>
</Layout>
