<script lang="ts">
	import { setContext } from 'svelte';
	import { Svedit, Session, KeyMapper } from 'svedit';
	import { document_schema, doc } from './schema.js';
	import { config } from './config.js';

	const session = new Session(document_schema, doc, config);
	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);
	let editable = $state(true);
</script>

<svelte:window onkeydown={(event) => key_mapper.handle_keydown(event)} />
<Svedit {session} path={[session.doc.document_id]} bind:editable />
