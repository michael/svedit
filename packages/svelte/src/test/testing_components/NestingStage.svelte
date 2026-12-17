<script>
	import Svedit from '../../lib/Svedit.svelte';
	import Layout from '../../routes/components/Layout.svelte';

	let { session } = $props();
</script>

<!-- The editor on the fixture's fixed stage, inside the app's global layout -->
<Layout>
	<div class="nf-stage">
		<Svedit {session} editable={true} path={[session.doc.document_id]} />
	</div>
</Layout>
