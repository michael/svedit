<script setup lang="ts">
import { Node, TextProperty } from '@svedit/vue';
import type { DocumentPath } from '@svedit/vue';

defineProps<{ path: DocumentPath }>();
</script>

<!-- No wrapper around the text property, to keep the number of DOM nodes to a
     minimum. The node carries the padding and the paragraph the measure, so
     the padding stays outside the text property's box, which the toolbar and
     the popovers anchor to (the headings get the same box from their wrapper). -->
<template>
	<Node :path="path" class="paragraph-block">
		<TextProperty
			tag="p"
			class="paragraph-text body"
			:path="[...path, 'content']"
			placeholder="Paragraph"
		/>
	</Node>
</template>

<style>
.paragraph-block {
	padding: var(--s-6);
}
/* The measure of the headings' `max-w-screen-lg` wrapper, less the
   padding that wrapper holds inside it. */
.paragraph-text {
	width: 100%;
	max-width: calc(1024px - 2 * var(--s-6));
	margin-inline: auto;
}
</style>
