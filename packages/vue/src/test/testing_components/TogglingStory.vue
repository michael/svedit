<script setup lang="ts">
/** A node component that takes its node array out of the page and puts it back. */
import { ref } from 'vue';
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import type { DocumentPath } from '../../lib/types.js';

defineProps<{ path: DocumentPath; mark?: unknown; annotations?: unknown }>();
const open = ref(true);
</script>

<template>
	<Node :path="path">
		<button class="toggle" contenteditable="false" @click="open = !open">Toggle</button>
		<NodeArrayProperty v-if="open" class="buttons" :path="[...path, 'buttons']" />
	</Node>
</template>
