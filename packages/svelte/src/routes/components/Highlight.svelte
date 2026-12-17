<script lang="ts">
	import { node_key_of } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import { get_svedit_context } from '../svedit_context.js';
	import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';

	const svedit = get_svedit_context();
	let { path, content }: { path: DocumentPath; content: string } = $props();
	let node: Nodes['highlight'] = $derived(svedit.session.get(path));
</script>

<mark id={node_key_of(svedit.session, path)} data-node-id={node.id}>
	{content}
</mark>

<style>
	mark {
		background: var(--accent);
		color: white;
	}
</style>
