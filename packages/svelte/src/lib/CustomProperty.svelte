<script lang="ts">
	import { getContext } from 'svelte';
	import { serialize_path } from '@svedit/core';
	import type { CustomPropertyProps, NodeRenderContext } from './types.js';

	let {
		path,
		tag = 'div',
		class: css_class,
		children,
		style,
		...rest
	}: CustomPropertyProps = $props();
	const owner = getContext<NodeRenderContext | undefined>('node_anchor');
	let anchored = $derived(owner?.anchored ?? true);
</script>

<svelte:element
	this={tag}
	class={css_class}
	data-type="property"
	data-path={serialize_path(path)}
	style="{anchored ? `anchor-name: --${serialize_path(path)};` : ''}{style ? ` ${style}` : ''}"
	{...rest}
>
	<!-- A single caret position that represents the selected property in the DOM -->
	<div class="property-selectable">
		<div class="svedit-selectable"><br /></div>
	</div>
	{@render children()}
</svelte:element>

<style>
	[data-type='property'] {
		position: relative;
	}
	.property-selectable {
		position: absolute;
		top: 0;
		left: 0;
		right: 0;
		bottom: 0;
		z-index: 1;
		outline: none;
		/* Position the hidden selectable element at the bottom so the
		   browser's native scroll-to-caret ensures the full property
		   is visible, not just the top edge. */
		display: none;
		align-items: flex-end;
		justify-content: center;
	}
	:global(.svedit.editable) .property-selectable {
		display: flex;
	}
	.svedit-selectable {
		caret-color: transparent;
	}
</style>
