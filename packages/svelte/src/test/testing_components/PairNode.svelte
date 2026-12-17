<script>
	import Node from '../../lib/Node.svelte';
	import NodeArrayProperty from '../../lib/NodeArrayProperty.svelte';

	let { path } = $props();
</script>

<!-- A node with two node arrays, see the pair fixture -->
<Node {path}>
	<NodeArrayProperty class="buttons" path={[...path, 'first']} />
	<NodeArrayProperty class="buttons" path={[...path, 'second']} />
</Node>
