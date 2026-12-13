<script setup lang="ts">
/** The editor on the fixture's fixed stage, inside the app's global layout. */
import Svedit from '../../lib/Svedit.vue';
import Layout from '../../routes/components/Layout.vue';
import type Session from '../../lib/Session.js';

defineProps<{ session: Session<any> }>();
</script>

<template>
	<Layout>
		<div class="nf-stage">
			<Svedit :session="session" :editable="true" :path="[session.doc.document_id]" />
		</div>
	</Layout>
</template>
