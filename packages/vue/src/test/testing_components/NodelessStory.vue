<script setup lang="ts">
/** A node component without a Node: its node array sits right inside the item. */
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import type { DocumentPath } from '../../lib/types.js';

// Declared so they do not fall through to the array element as attributes
defineProps<{ path: DocumentPath; mark?: unknown; annotations?: unknown }>();
</script>

<template>
	<NodeArrayProperty class="buttons" :path="[...path, 'buttons']" />
</template>
