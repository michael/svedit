<script lang="ts">
	import { Svedit, Session, KeyMapper, fill_document_defaults } from 'svedit';
	import { setContext } from 'svelte';
	import { playground_config } from '../../playground/playground_config.js';
	import { playground_schema } from '../../playground/playground_schema.js';
	import { lab_doc } from './lab_doc.js';

	// Culling off always: this page exists to be measured.
	const session = new Session(
		playground_schema,
		fill_document_defaults(lab_doc, playground_schema),
		{
			...playground_config,
			visibility_culling: false
		}
	);
	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	const params = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search);
	let editable = $state(params ? !params.has('view') : true);
</script>

<svelte:head><title>Svedit lab: nesting geometry</title></svelte:head>

<div class="lab">
	<Svedit {session} bind:editable path={[session.doc.document_id]} />
</div>

<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />

<style>
	/* Fixed geometry so a capture frames the same pixels every run. Nothing
	   here may depend on the viewport. */
	.lab {
		width: 560px;
		margin: 0;
		padding: 40px 24px;
		font-family: ui-monospace, 'SF Mono', Menlo, monospace;
	}
</style>
