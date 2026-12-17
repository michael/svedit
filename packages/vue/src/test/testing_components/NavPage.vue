<script setup lang="ts">
/**
 * A page that shows one nav above and below its body, from the node
 * properties `header` and `footer`.
 */
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import type { DocumentPath } from '../../lib/types.js';
import Nav from './Nav.vue';

defineProps<{ path: DocumentPath }>();
</script>

<template>
	<Node :path="path">
		<div class="page">
			<Nav :path="[...path, 'header']" />
			<NodeArrayProperty class="body-node-array" :path="[...path, 'body']" />
			<Nav :path="[...path, 'footer']" />
		</div>
	</Node>
</template>
