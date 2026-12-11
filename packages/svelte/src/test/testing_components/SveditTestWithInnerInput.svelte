<script lang="ts">
	import { onMount, setContext } from 'svelte';
	import Svedit from '../../lib/Svedit.svelte';
	import { KeyMapper } from '../../lib/index.js';
	import Layout from '../../routes/components/Layout.svelte';

	let {
		session,
		editable = $bindable(true),
		key_mapper = new KeyMapper()
	}: { session: any; editable?: boolean; key_mapper?: KeyMapper } = $props();

	// svelte-ignore state_referenced_locally
	setContext('key_mapper', key_mapper);

	let wrapper_el: HTMLElement;

	// A form an app renders inside the canvas: an input in a non-editable island
	onMount(() => {
		const island = document.createElement('div');
		island.contentEditable = 'false';
		const input = document.createElement('input');
		input.dataset.testid = 'inner-input';
		input.setAttribute('aria-label', 'Inner input');
		island.appendChild(input);
		wrapper_el.querySelector('.svedit-canvas')!.appendChild(island);
	});
</script>

<div bind:this={wrapper_el}>
	<Layout>
		<Svedit {session} bind:editable path={[session.doc.document_id]} />
	</Layout>
</div>

<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />
