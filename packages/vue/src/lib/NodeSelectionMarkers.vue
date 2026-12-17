<script setup lang="ts">
import { computed, inject } from 'vue';
import { property_anchor_name } from '@svedit/core';
import type { SveditRenderContext } from './types.js';

const svedit = inject<SveditRenderContext>('svedit')!;
// Names of the selected nodes that carry their anchor name: the ones near the
// viewport and the two ends (see the visibility registry's selection_frames)
const frames = computed(() => [...svedit.visibility_registry.selection_frames]);
</script>

<template>
	<div
		v-if="svedit.session.selection?.type === 'property'"
		class="selected-property-overlay"
		:class="{ unfocused: !svedit.canvas_focused }"
		:style="`position-anchor: ${property_anchor_name(svedit.session, svedit.session.selection.path)};`"
	></div>

	<div
		v-for="name in frames"
		:key="name"
		class="selected-node-overlay"
		:class="{ unfocused: !svedit.canvas_focused }"
		:style="`position-anchor: --n-${name};`"
	></div>
</template>

<style scoped>
.selected-node-overlay,
.selected-property-overlay {
	/* Selection frame: a single 1px outline, offset -0.5px so the
		   hairline centers on the node's edge and neighboring frames merge
		   into one shared line. Alternatives tried and rejected:
		   - Plain 1px border: adjacent selected nodes stack their borders
		     into a 2px seam between them, which looks ugly.
		   - Thick translucent frame (8px border) plus an inner hairline
		     outline: multiple nested lines take more cognitive effort to
		     parse than a single line.
		   - Inset box-shadow rings (1px stroke + 8px translucent): same
		     layered-frame look, same objection.
		   Performance note: outlines don't participate in layout, so
		   selection changes can't trigger reflows. */
	position: absolute;
	background: var(--editing-muted);
	outline: 1px solid var(--editing);
	outline-offset: -0.5px;
	border-radius: 1px;
	top: anchor(top);
	left: anchor(left);
	bottom: anchor(bottom);
	right: anchor(right);
	pointer-events: none;
	z-index: 12;
}

.selected-node-overlay.unfocused,
.selected-property-overlay.unfocused {
	background: oklch(from var(--editing-muted) l 0 h / alpha);
	outline-color: oklch(from var(--editing) l 0 h);
}
</style>
