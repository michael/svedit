<script lang="ts">
	import { Node, NodeArrayProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<NodeArrayProperty path={[...path, 'body']} />
</Node>
