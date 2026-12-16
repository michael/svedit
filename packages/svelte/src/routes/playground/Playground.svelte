<script lang="ts">
	import { setContext } from 'svelte';
	import { Svedit, Session, KeyMapper, fill_document_defaults } from 'svedit';
	import type { Document } from 'svedit';
	import { playground_config } from './playground_config.js';
	import { playground_schema } from './playground_schema.js';

	/**
	 * The playground page, shared by the English route and the Arabic one.
	 * `dir` and `lang` go on the wrapper, so the whole page, the gap chrome
	 * included, flows in that direction.
	 */
	let {
		doc,
		title,
		dir = 'ltr',
		lang = 'en',
		other_language
	}: {
		doc: Document;
		title: string;
		dir?: 'ltr' | 'rtl';
		lang?: string;
		other_language: { href: string; label: string; lang: string };
	} = $props();

	// Gaps position only near the viewport, as in production. ?nocull positions
	// every gap on the page, which is slow (a drag re-lays out all of them) but
	// lets a script measure the whole page.
	const culling = !new URLSearchParams(window.location.search).has('nocull');
	// svelte-ignore state_referenced_locally
	const session = new Session(playground_schema, fill_document_defaults(doc, playground_schema), {
		...playground_config,
		visibility_culling: culling
	});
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
	<title>{title}</title>
</svelte:head>

<div class="playground" {dir} {lang}>
	<Svedit {session} bind:editable path={[session.doc.document_id]} />

	<div class="playground-bar">
		<a href={other_language.href} lang={other_language.lang} data-sveltekit-reload>
			{other_language.label}
		</a>
		<button type="button" onclick={() => (editable = !editable)}>
			{editable ? 'View' : 'Edit'}
		</button>
		<button type="button" onclick={() => (show_debug = !show_debug)}>Selection</button>
		{#if show_debug}
			<pre class="playground-debug" dir="ltr">{JSON.stringify(
					session.selection || {},
					null,
					' '
				)}</pre>
		{/if}
	</div>
</div>

<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />

<style>
	.playground-bar {
		position: fixed;
		top: var(--s-4);
		inset-inline-end: var(--s-4);
		display: flex;
		gap: var(--s-2);
		align-items: flex-start;
		z-index: 100;
	}
	.playground-bar button,
	.playground-bar a {
		padding: var(--s-1) var(--s-3);
		border: 1px solid var(--border);
		border-radius: 999px;
		background: var(--background);
		color: var(--foreground);
		font: inherit;
		text-decoration: none;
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
