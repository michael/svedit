<script setup lang="ts">
/**
 * Node component for every node type of the reveal fixture (demo-shared,
 * reveal_fixture.ts).
 */
import { computed, inject } from 'vue';
import '@svedit/demo-shared/src/reveal_fixture.css';
import Node from '../../lib/Node.vue';
import NodeArrayProperty from '../../lib/NodeArrayProperty.vue';
import TextProperty from '../../lib/TextProperty.vue';
import type { DocumentPath, SveditRenderContext } from '../../lib/types.js';

const props = defineProps<{ path: DocumentPath }>();
const svedit = inject<SveditRenderContext>('svedit')!;
const node = computed(() => svedit.session.get(props.path));
const type = computed(() => node.value.type);
const index = computed(() => Number(props.path.at(-1)) || 0);
// A tab's group is the tabs node it sits in
const group = computed(() =>
	type.value === 'rv_tab' ? svedit.session.get(props.path.slice(0, -2)).id : ''
);
</script>

<template>
	<Node v-if="type === 'rv_page'" :path="path">
		<NodeArrayProperty class="rv-body" :path="[...path, 'body']" />
	</Node>
	<Node v-else-if="type === 'rv_text'" :path="path">
		<TextProperty tag="p" class="rv-text-content" :path="[...path, 'content']" />
	</Node>
	<Node v-else-if="type === 'rv_tabs'" :path="path">
		<NodeArrayProperty
			class="rv-tabs"
			:path="[...path, 'items']"
			:style="`--tab-count: ${node.items?.nodes.length ?? 0};`"
		/>
	</Node>
	<Node
		v-else-if="type === 'rv_tab'"
		:path="path"
		tag="details"
		:name="`rv-tabs-${group}`"
		:open="index === 0"
		class="rv-tab"
		:style="`--tab-col: ${index + 1};`"
	>
		<summary class="rv-tab-head">
			<div>
				<TextProperty class="rv-tab-label" :path="[...path, 'label']" />
			</div>
		</summary>
		<div class="rv-tab-panel">
			<NodeArrayProperty class="rv-tab-content" :path="[...path, 'content']" />
		</div>
	</Node>
	<Node v-else-if="type === 'rv_accordion'" :path="path">
		<NodeArrayProperty class="rv-accordion" :path="[...path, 'items']" />
	</Node>
	<Node v-else :path="path" tag="details" class="rv-item">
		<summary class="rv-item-question">
			<div>
				<TextProperty class="rv-item-q" :path="[...path, 'question']" />
			</div>
		</summary>
		<div class="rv-item-answer">
			<NodeArrayProperty class="rv-item-content" :path="[...path, 'answer']" />
		</div>
	</Node>
</template>
