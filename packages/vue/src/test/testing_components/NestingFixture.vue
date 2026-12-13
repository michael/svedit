<script setup lang="ts">
/**
 * Node component for every node type of the nesting fixture
 * (demo-shared, nesting_fixture.ts).
 */
import { computed, inject } from 'vue';
import '@svedit/demo-shared/src/nesting_fixture.css';
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import TextProperty from '../../lib/TextProperty.vue';
import type { DocumentPath, SveditRenderContext } from '../../lib/types.js';

const props = defineProps<{ path: DocumentPath }>();
const svedit = inject<SveditRenderContext>('svedit')!;
const node = computed(() => svedit.session.get(props.path));
const type = computed(() => node.value.type);
</script>

<template>
	<Node v-if="type === 'nf_page'" :path="path">
		<NodeArrayProperty class="nf-body" :path="[...path, 'body']" />
	</Node>
	<Node v-else-if="type === 'nf_text'" :path="path">
		<TextProperty tag="p" class="nf-text-content" :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'nf_section'" :path="path" class="nf-section">
		<NodeArrayProperty class="nf-section-children" :path="[...path, 'children']" />
	</Node>
	<Node v-else-if="type === 'nf_table'" :path="path">
		<NodeArrayProperty class="nf-rows" :path="[...path, 'rows']" />
	</Node>
	<Node v-else-if="type === 'nf_row'" :path="path">
		<NodeArrayProperty class="nf-cells" :path="[...path, 'cells']" />
	</Node>
	<Node v-else-if="type === 'nf_cell'" :path="path" class="nf-cell">
		<TextProperty class="nf-cell-content" :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'nf_wrap'" :path="path">
		<NodeArrayProperty
			class="nf-wrap"
			:path="[...path, 'tiles']"
			:style="`--nf-columns: ${node.columns ?? 3};`"
		/>
	</Node>
	<Node v-else-if="type === 'nf_tile'" :path="path" class="nf-tile">
		<TextProperty class="nf-tile-content" :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'nf_deck'" :path="path">
		<NodeArrayProperty class="nf-deck" :path="[...path, 'cards']" />
	</Node>
	<Node v-else-if="type === 'nf_card'" :path="path" class="nf-card" data-select="node">
		<TextProperty class="nf-card-title" :path="[...path, 'title']" />
	</Node>
	<Node v-else-if="type === 'nf_list'" :path="path">
		<NodeArrayProperty class="nf-list" :path="[...path, 'items']" />
	</Node>
	<Node v-else-if="type === 'nf_item'" :path="path" class="nf-item">
		<TextProperty class="nf-item-question" :path="[...path, 'question']" />
		<NodeArrayProperty class="nf-item-answer" :path="[...path, 'answer']" />
	</Node>
</template>
