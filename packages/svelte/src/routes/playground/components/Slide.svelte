<script lang="ts">
	import { Node, TextProperty } from 'svedit';
	import type { DocumentPath } from 'svedit';

	let { path }: { path: DocumentPath } = $props();
</script>

<Node {path} class="pg-slide">
	<TextProperty
		tag="h3"
		class="heading3 pg-slide-title"
		path={[...path, 'title']}
		placeholder="Slide"
	/>
	<TextProperty tag="p" class="body pg-slide-body" path={[...path, 'body']} placeholder="Body" />
</Node>

<style>
	:global {
		.pg-slide {
			flex: 0 0 calc(100% - 2 * var(--peek));
			scroll-snap-align: start;
			padding: var(--s-6);
			border: 1px solid var(--border);
			border-radius: var(--s-2);
			background: color-mix(in oklch, var(--background) 96%, var(--foreground));
		}
		.pg-slide-title,
		.pg-slide-body {
			margin: 0;
		}
		.pg-slide-title {
			margin-block-end: var(--s-2);
		}
	}
</style>
