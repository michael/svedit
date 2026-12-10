<script setup lang="ts">
import { Node, NodeArrayProperty } from '@svedit/vue';
import type { DocumentPath } from '@svedit/vue';
defineProps<{ path: DocumentPath }>();
</script>

<template>
	<Node :path="path">
		<NodeArrayProperty :path="[...path, 'body']" />
	</Node>
</template>
