<script setup lang="ts">
import Svedit from '../../lib/Svedit.vue';
import Layout from '../../routes/components/Layout.vue';
import type Session from '../../lib/Session.js';

// The editor inside a fixed-height scroller, as when it is embedded in a
// scrolling pane of a larger page
const { height = 300, scroll_padding_bottom = 0 } = defineProps<{
	session: Session<any>;
	height?: number;
	scroll_padding_bottom?: number;
}>();
</script>

<template>
	<div
		class="test-scroller"
		:style="{
			height: `${height}px`,
			overflow: 'auto',
			scrollPaddingBottom: `${scroll_padding_bottom}px`
		}"
	>
		<Layout>
			<Svedit :session="session" :editable="true" :path="[session.doc.document_id]" />
		</Layout>
	</div>
</template>
