<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	import Nav from './Nav.svelte';

	// The shared document's page: the same nav node above and below the body,
	// referenced from two node properties (lab_schema.ts).
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<div class="page">
		<Nav path={[...path, 'header']} />
		<NodeArrayProperty class="body-node-array" path={[...path, 'body']} />
		<Nav path={[...path, 'footer']} />
	</div>
</Node>

<style>
	:global {
		.body-node-array {
			display: grid;
			grid-template-columns: 1fr;
		}
	}
</style>
