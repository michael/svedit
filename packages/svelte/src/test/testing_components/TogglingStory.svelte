<script>
	import Node from '../../lib/Node.svelte';
	import NodeArrayProperty from '../../lib/NodeArrayProperty.svelte';

	let { path } = $props();
	let open = $state(true);
</script>

<!-- A node component that takes its node array out of the page and puts it back -->
<Node {path}>
	<button class="toggle" contenteditable="false" onclick={() => (open = !open)}>Toggle</button>
	{#if open}
		<NodeArrayProperty class="buttons" path={[...path, 'buttons']} />
	{/if}
</Node>
