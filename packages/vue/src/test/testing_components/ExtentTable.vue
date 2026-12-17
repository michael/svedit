<script setup lang="ts">
/**
 * Node component for every node type of the gap_extent fixture: a table
 * whose rows are row-flow arrays of cells, cells holding a nested column of
 * texts, and tabs whose reference box is moved to their head.
 */
import { computed, inject } from 'vue';
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import TextProperty from '../../lib/TextProperty.vue';
import type { DocumentPath, SveditRenderContext } from '../../lib/types.js';

const props = defineProps<{ path: DocumentPath }>();
const svedit = inject<SveditRenderContext>('svedit')!;
const type = computed(() => svedit.session.get(props.path).type);
</script>

<template>
	<Node v-if="type === 'xt_document'" :path="path">
		<NodeArrayProperty class="xt-body" :path="[...path, 'body']" />
	</Node>
	<Node v-else-if="type === 'xt_table'" :path="path">
		<div class="xt-table">
			<NodeArrayProperty class="xt-rows" :path="[...path, 'rows']" />
		</div>
	</Node>
	<Node v-else-if="type === 'xt_row'" :path="path">
		<NodeArrayProperty class="xt-cells" :path="[...path, 'cells']" />
	</Node>
	<Node v-else-if="type === 'xt_cell'" :path="path" class="xt-cell">
		<NodeArrayProperty class="xt-cell-content" :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'xt_text'" :path="path">
		<TextProperty :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'xt_tab'" :path="path" class="xt-tab">
		<div class="xt-tab-head">
			<TextProperty :path="[...path, 'title']" />
		</div>
		<div class="xt-tab-panel"></div>
	</Node>
</template>

<style>
.xt-body {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 40px;
	padding: 40px 30px;
}
/* The table names itself, and each row of cells spans its column gaps
   across it */
.xt-table {
	anchor-name: --xt-table;
	padding: 12px;
}
.xt-rows {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 20px;
}
.xt-cells {
	--row: 1;
	--node-caret-extent: --xt-table;
	display: flex;
	flex-direction: row;
	gap: 24px;
}
.xt-cell {
	width: 120px;
}
.xt-cell-content {
	--row: 0;
	display: flex;
	flex-direction: column;
	gap: 16px;
}
/* A tab keeps the box name, its head takes the reference box */
.xt-tab {
	anchor-name: var(--node-box);
}
.xt-tab > .xt-tab-head {
	anchor-name: var(--node-anchor);
	margin-left: 60px;
	width: 150px;
}
.xt-tab-panel {
	height: 30px;
}
</style>
