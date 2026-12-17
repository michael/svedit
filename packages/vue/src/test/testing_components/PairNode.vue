<script setup lang="ts">
/** A node with two node arrays, see the pair fixture. */
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import type { DocumentPath } from '../../lib/types.js';

defineProps<{ path: DocumentPath; mark?: unknown; annotations?: unknown }>();
</script>

<template>
	<Node :path="path">
		<NodeArrayProperty class="buttons" :path="[...path, 'first']" />
		<NodeArrayProperty class="buttons" :path="[...path, 'second']" />
	</Node>
</template>
