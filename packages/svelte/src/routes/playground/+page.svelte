<script lang="ts">
	import { setContext } from 'svelte';
	import { Svedit, Session, KeyMapper, fill_document_defaults } from 'svedit';
	import { playground_config } from './playground_config.js';
	import { playground_doc } from './playground_doc.js';
	import { playground_schema } from './playground_schema.js';

	// Gaps position only near the viewport, as in production. ?nocull positions
	// every gap on the page, which is slow (a drag re-lays out all of them) but
	// lets a script measure the whole page.
	const culling = !new URLSearchParams(window.location.search).has('nocull');
	const session = new Session(
		playground_schema,
		fill_document_defaults(playground_doc, playground_schema),
		{ ...playground_config, visibility_culling: culling }
	);
	let editable = $state(true);
	let show_debug = $state(false);

	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	// Dev only: lets a debugger or a browser script drive real transactions.
	if (import.meta.env.DEV && typeof window !== 'undefined') {
		(window as unknown as { __playground_session: unknown }).__playground_session = session;
	}
</script>

<svelte:head>
	<title>Svedit playground: insertion geometry</title>
</svelte:head>

<div class="playground">
	<Svedit {session} bind:editable path={[session.doc.document_id]} />

	<div class="playground-bar">
		<button type="button" onclick={() => (editable = !editable)}>
			{editable ? 'View' : 'Edit'}
		</button>
		<button type="button" onclick={() => (show_debug = !show_debug)}>Selection</button>
		{#if show_debug}
			<pre class="playground-debug">{JSON.stringify(session.selection || {}, null, ' ')}</pre>
		{/if}
	</div>
</div>

<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />

<style>
	.playground-bar {
		position: fixed;
		top: var(--s-4);
		right: var(--s-4);
		display: flex;
		gap: var(--s-2);
		align-items: flex-start;
		z-index: 100;
	}
	.playground-bar button {
		padding: var(--s-1) var(--s-3);
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--background);
		color: var(--foreground);
		cursor: pointer;
	}
	.playground-debug {
		max-width: 22rem;
		max-height: 12lh;
		overflow: auto;
		padding: var(--s-2);
		font-size: 11px;
		background: var(--background);
		border: 1px solid var(--border);
	}
</style>
