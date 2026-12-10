<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';
	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path}>
	<TextProperty tag="p" path={[...path, 'content']} placeholder="Paragraph" />
</Node>
