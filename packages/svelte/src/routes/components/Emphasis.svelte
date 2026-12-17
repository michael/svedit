<script lang="ts">
	import { node_key_of } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import { get_svedit_context } from '../svedit_context.js';
	import type { Nodes } from '@svedit/demo-shared/src/demo_schema.js';

	const svedit = get_svedit_context();
	let { path, content }: { path: DocumentPath; content: string } = $props();
	let node: Nodes['emphasis'] = $derived(svedit.session.get(path));
</script>

<em id={node_key_of(svedit.session, path)} data-node-id={node.id}>{content}</em>
