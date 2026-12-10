<script setup lang="ts">
import { onBeforeUnmount, onMounted, provide, ref } from 'vue';
import { Svedit, Session, KeyMapper } from '@svedit/vue';
import '@svedit/vue/svedit.css';
import { document_schema, doc } from './schema.js';
import { config } from './config.js';

const session = new Session(document_schema, doc, config);
const key_mapper = new KeyMapper();
provide('key_mapper', key_mapper);
const editable = ref(true);

const handle_keydown = (event: KeyboardEvent) => key_mapper.handle_keydown(event);
onMounted(() => window.addEventListener('keydown', handle_keydown));
onBeforeUnmount(() => window.removeEventListener('keydown', handle_keydown));
</script>

<template>
	<Svedit :session="session" :path="[session.doc.document_id]" v-model:editable="editable" />
</template>
