<script setup lang="ts">
/** A row of buttons; NavPage mounts it twice, from `header` and `footer`. */
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import type { DocumentPath } from '../../lib/types.js';

defineProps<{ path: DocumentPath }>();
</script>

<template>
	<Node :path="path" class="lab-nav">
		<NodeArrayProperty class="lab-nav-items" :path="[...path, 'items']" />
	</Node>
</template>
