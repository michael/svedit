// Main exports for the svedit library
export { default as Svedit } from './Svedit.svelte';
export { default as TextProperty } from './TextProperty.svelte';
export { default as CustomProperty } from './CustomProperty.svelte';
export { default as Node } from './Node.svelte';
export { default as NodeArrayProperty } from './NodeArrayProperty.svelte';
export { default as NodeGap } from './NodeGap.svelte';
export { default as NodeGapMarkers } from './NodeGapMarkers.svelte';
export { default as NodeCaret } from './NodeCaret.svelte';
export { default as NodeSelectionMarkers } from './NodeSelectionMarkers.svelte';

// The Session with Svelte reactivity (shadows the core Session re-exported below)
export { default as Session } from './Session.svelte.js';

// Everything framework-independent comes from @svedit/core
export * from '@svedit/core';

// Public types: the core types plus component props and render contexts
export type * from './types.js';
