<script setup lang="ts">
import { Node, TextProperty } from '@svedit/vue';
import type { DocumentPath } from '@svedit/vue';
defineProps<{ path: DocumentPath }>();
</script>

<template>
	<Node :path="path">
		<TextProperty tag="p" :path="[...path, 'content']" placeholder="Paragraph" />
	</Node>
</template>
