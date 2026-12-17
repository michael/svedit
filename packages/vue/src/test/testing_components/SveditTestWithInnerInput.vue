<script setup lang="ts">
import { onBeforeUnmount, onMounted, provide, ref } from 'vue';
import Svedit from '../../lib/Svedit.vue';
import { KeyMapper } from '../../lib/index.js';
import Layout from '../../routes/components/Layout.vue';
import type Session from '../../lib/Session.js';

const props = withDefaults(
	defineProps<{ session: Session<any>; editable?: boolean; key_mapper?: KeyMapper }>(),
	{ editable: true, key_mapper: undefined }
);

const key_mapper = props.key_mapper ?? new KeyMapper();
provide('key_mapper', key_mapper);

// Commands and tests switch modes through the context, like v-model
const editable = ref(props.editable);
const handle_keydown = (event: KeyboardEvent) => key_mapper.handle_keydown(event);
const wrapper_el = ref<HTMLElement>();

// A form an app renders inside the canvas: an input in a non-editable island
onMounted(() => {
	window.addEventListener('keydown', handle_keydown);
	const island = document.createElement('div');
	island.contentEditable = 'false';
	const input = document.createElement('input');
	input.dataset.testid = 'inner-input';
	input.setAttribute('aria-label', 'Inner input');
	island.appendChild(input);
	wrapper_el.value!.querySelector('.svedit-canvas')!.appendChild(island);
});
onBeforeUnmount(() => window.removeEventListener('keydown', handle_keydown));
</script>

<template>
	<div ref="wrapper_el">
		<Layout>
			<Svedit :session="session" v-model:editable="editable" :path="[session.doc.document_id]" />
		</Layout>
	</div>
</template>
