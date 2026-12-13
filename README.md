# Svedit

Svedit offers structured, full page content editing: model content in JSON, render it with your own components, and **edit it directly in the layout**. It's available for Svelte 5, React 19 and Vue 3.

- Try the [Svedit demo](https://svedit.dev)
- Try [Editable](https://editable.website) — build Svelte websites you can edit on the page

| Package                              | npm name        | What it is                                                                             |
| ------------------------------------ | --------------- | -------------------------------------------------------------------------------------- |
| [`packages/core`](packages/core)     | `@svedit/core`  | Document model, Session, Transaction, Command, transforms, paste and export, all types |
| [`packages/svelte`](packages/svelte) | `svedit`        | Svelte 5 components and a Session with Svelte reactivity. Demo at `/`                  |
| [`packages/react`](packages/react)   | `@svedit/react` | React 19 components, hooks and a snapshot-based store. Demo at `/react/`               |
| [`packages/vue`](packages/vue)       | `@svedit/vue`   | Vue 3 components and a Session with Vue reactivity. Demo at `/vue/`                    |
| `packages/demo-shared`               | private         | Demo document, schema and styles, the framework switcher and the perftest suite        |

Each binding re-exports everything from the core, so `import { Session, Transaction, define_document_schema } from 'svedit'` keeps working, and the React and Vue packages export the same names from `@svedit/react` and `@svedit/vue`. The document format, schema language, Session and Transaction API, transforms, commands, keymaps, clipboard payload and CSS tokens are identical across the three: a document edited in the Svelte version loads unchanged in the React or Vue version. Only the rendering layer differs, and this README calls out those differences where they matter.

## Why Svedit?

Because there's currently no editor lightweight enough to ship with your website. Svedit fills that gap: **your content is your editor**, with no context switching between a backend and the live site. Svedit just gives you the gluing pieces around **defining a custom document model** and **mapping DOM selections** to the internal model and vice versa.

## Principles

**Simplicity over completeness:** Svedit doesn't guess what your app needs or offer ready-made blocks. Instead, we keep the core lean and provide carefully crafted examples showing how to build anything on top — without compromising flexibility.

**White-box library:** We expose the internals of the library to allow you to customize and extend it to your needs. That means a little bit more work upfront, but in return lets you control "everything" — the toolbar, the overlays, or how fast the node caret blinks.

**Chromeless canvas:** Svedit keeps the editing canvas chromeless, meaning there are no UI elements like toolbars or menus mingled with the content. You can interact with text directly, but everything else happens via tools shown in separate overlays or in the fixed toolbar.

**Native-first:** Svedit favors standardized native browser solutions over custom ones whenever possible — using browser-based rendering and the browser's selection APIs underneath, rather than reimplementing them (e.g. by building on [pretext](https://github.com/chenglou/pretext)). When we hit browser bugs, we try to get them fixed upstream (in collaboration with the W3C editing working group). Workarounds we add are intended to be temporary, until the underlying issue is fixed by browser vendors. And where we believe there's a better way to solve a problem than what's currently specified, we lobby for it to become a new (or improved) web standard.

## Installation

```bash
pnpm add svedit          # Svelte 5
pnpm add @svedit/react   # React 19
pnpm add @svedit/vue     # Vue 3
```

The Svelte package ships its styles inside the components, so nothing else is needed. The React and Vue packages ship one stylesheet that you import once, next to the editor:

```js
import '@svedit/react/svedit.css'; // React
import '@svedit/vue/svedit.css'; // Vue
```

If you prefer to start from a running app, the [hello-svedit](https://github.com/michael/hello-svedit) template is a minimal SvelteKit project; for React and Vue, the demos in [`packages/react/src/routes`](packages/react/src/routes) and [`packages/vue/src/routes`](packages/vue/src/routes) are the reference. The demos share one schema ([`demo_schema.ts`](packages/demo-shared/src/demo_schema.ts)); each has its own config ([`demo_config.ts`](packages/svelte/src/routes/demo_config.ts)), toolbar and overlays you can copy and adapt.

### Browser support

Node gaps and their markers are placed with CSS anchor positioning, and their insets use `sign()`, `abs()` and `anchor-size()` as well. That sets the minimum to Chrome and Edge 138, Safari 26 and Firefox 147. Chromium browsers from 125 to 137 support anchor positioning but not all of these functions in an inset: there the gap and marker insets are invalid, so gap hit areas and insertion markers collapse, in column layouts too. Chromium-based browsers that lag behind Chrome's releases are affected the same way.

## Quick start

A Svedit app has three framework-neutral parts — a schema, a document and a config — plus one node component per node type and a page that mounts `<Svedit>`. The schema and document below are shared by all three examples.

```js
import { define_document_schema } from 'svedit'; // or '@svedit/react', '@svedit/vue'

export const document_schema = define_document_schema({
	page: {
		kind: 'document',
		properties: {
			body: { type: 'node_array', node_types: ['paragraph'], default_node_type: 'paragraph' }
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			content: { type: 'text', mark_types: ['strong'], allow_newlines: true }
		}
	},
	strong: { kind: 'mark', properties: {} }
});

export const doc = {
	document_id: 'page_1',
	nodes: {
		page_1: {
			id: 'page_1',
			type: 'page',
			body: { nodes: ['paragraph_1'], marks: [], annotations: [] }
		},
		paragraph_1: {
			id: 'paragraph_1',
			type: 'paragraph',
			content: { content: 'Hello world.', marks: [], annotations: [] }
		}
	}
};
```

The config maps node types to components and wires up commands and keybindings. Only the component imports differ per framework:

```js
import {
	define_keymap,
	UndoCommand,
	RedoCommand,
	ToggleMarkCommand,
	BreakTextNodeCommand,
	InsertDefaultNodeCommand
} from 'svedit';

export const config = {
	node_components: { page: Page, paragraph: Paragraph, strong: Strong },
	inserters: {
		paragraph: (tr, content = { content: '', marks: [], annotations: [] }) => {
			const id = tr.generate_id();
			tr.create({ id, type: 'paragraph', content });
			tr.insert_nodes([id]);
			// insert_nodes leaves a node selection after the new node: put the caret into it
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		}
	},
	create_commands_and_keymap: (context) => {
		const commands = {
			undo: new UndoCommand(context),
			redo: new RedoCommand(context),
			toggle_strong: new ToggleMarkCommand('strong', context),
			break_text_node: new BreakTextNodeCommand(context),
			insert_default_node: new InsertDefaultNodeCommand(context)
		};
		const keymap = define_keymap({
			'meta+z,ctrl+z': [commands.undo],
			'meta+shift+z,ctrl+shift+z': [commands.redo],
			'meta+b,ctrl+b': [commands.toggle_strong],
			enter: [commands.break_text_node, commands.insert_default_node]
		});
		return { commands, keymap };
	}
};
```

### Svelte

```svelte
<!-- Paragraph.svelte -->
<script>
	import { Node, TextProperty } from 'svedit';
	let { path } = $props();
</script>

<Node {path}>
	<TextProperty tag="p" path={[...path, 'content']} placeholder="Paragraph" />
</Node>
```

```svelte
<!-- +page.svelte -->
<script>
	import { setContext } from 'svelte';
	import { Svedit, Session, KeyMapper } from 'svedit';
	import { document_schema, doc } from './schema.js';
	import { config } from './config.js';

	const session = new Session(document_schema, doc, config);
	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);
	let editable = $state(true);
</script>

<svelte:window onkeydown={(event) => key_mapper.handle_keydown(event)} />
<Svedit {session} path={[session.doc.document_id]} bind:editable />
```

### React

```jsx
// Paragraph.jsx
import { Node, TextProperty } from '@svedit/react';

export default function Paragraph({ path }) {
	return (
		<Node path={path}>
			<TextProperty tag="p" path={[...path, 'content']} placeholder="Paragraph" />
		</Node>
	);
}
```

```jsx
// App.jsx
import { useEffect, useState } from 'react';
import { Svedit, Session, KeyMapper, KeyMapperContext } from '@svedit/react';
import '@svedit/react/svedit.css';
import { document_schema, doc } from './schema.js';
import { config } from './config.js';

export default function App() {
	const [session] = useState(() => new Session(document_schema, doc, config));
	const [key_mapper] = useState(() => new KeyMapper());
	const [editable, set_editable] = useState(true);

	useEffect(() => {
		const handle_keydown = (event) => key_mapper.handle_keydown(event);
		window.addEventListener('keydown', handle_keydown);
		return () => window.removeEventListener('keydown', handle_keydown);
	}, [key_mapper]);

	return (
		<KeyMapperContext.Provider value={key_mapper}>
			<Svedit
				session={session}
				path={[session.doc.document_id]}
				editable={editable}
				on_editable_change={set_editable}
			/>
		</KeyMapperContext.Provider>
	);
}
```

### Vue

```vue
<!-- Paragraph.vue -->
<script setup>
import { Node, TextProperty } from '@svedit/vue';
defineProps(['path']);
</script>

<template>
	<Node :path="path">
		<TextProperty tag="p" :path="[...path, 'content']" placeholder="Paragraph" />
	</Node>
</template>
```

```vue
<!-- App.vue -->
<script setup>
import { onBeforeUnmount, onMounted, provide, ref } from 'vue';
import { Svedit, Session, KeyMapper } from '@svedit/vue';
import '@svedit/vue/svedit.css';
import { document_schema, doc } from './schema.js';
import { config } from './config.js';

const session = new Session(document_schema, doc, config);
const key_mapper = new KeyMapper();
provide('key_mapper', key_mapper);
const editable = ref(true);

const handle_keydown = (event) => key_mapper.handle_keydown(event);
onMounted(() => window.addEventListener('keydown', handle_keydown));
onBeforeUnmount(() => window.removeEventListener('keydown', handle_keydown));
</script>

<template>
	<Svedit :session="session" :path="[session.doc.document_id]" v-model:editable="editable" />
</template>
```

The key mapper is optional: without one, `<Svedit>` still renders and edits, but the keymap returned by `create_commands_and_keymap` is not pushed when the canvas gains focus. See [Scope-aware keyboard shortcuts](#scope-aware-keyboard-shortcuts).

## How it works

Svedit connects eight key pieces:

1. **Schema** - Define your content structure (node types, properties, marks, annotations)
2. **Document** - An actual document, containing a `document_id` and a flat map of nodes that hold the content
3. **Session** - Manages the document, selection state, and history
4. **Transaction** - Groups multiple document operations (create, delete, set, splice) into a single atomic unit with undo/redo support
5. **Transforms** - Higher-level composable functions that run inside a transaction (e.g., `break_text_node`, `join_text_node`) to modify the document.
6. **Config** - Maps node types to components, provides commands and optional inserters
7. **Components** - Render your content with your framework (one component per node type)
8. **Commands** - User actions (bold text, insert node, undo/redo) that modify the session

**The flow:**

- Define a schema → create a session → provide config → render with the `<Svedit>` component
- User interactions trigger commands → commands create transactions → which run transforms to modify the document → session applies the transaction → the framework's reactivity (or, in React, the session subscription) updates the UI
- Native DOM selections are mapped to Svedit's internal selection model

## Schema

You can use a simple JSON-compatible schema definition language to enforce constraints on your documents. E.g. to make sure a page node always has a property body with references to nodes that are allowed within a page.

First off, everything is a node. The page is a node, and so is a paragraph, a list, a list item, a nav and a nav item.

Each node has a `kind` that determines its behavior:

- `document`: A top-level node accessible via a route (e.g. a page, event)
- `block`: A structured node that contains other nodes or properties
- `text`: A node with editable text content (can be split and joined)
- `mark`: A content-level range applied to text or a node array (bold, link, section, etc.). Marks are mutually exclusive and render in-place.
- `annotation`: A metadata/overlay range applied to text or a node array (comments, markers, etc.). Annotations may overlap and are data-only.

### Choosing between `text` and `block`

`kind: 'text'` opts into the split/join system (`break_text_node`, `join_text_node`), which assumes:

- The node has exactly **one** `text` property named **`content`**
- Pressing Enter splits the node into two nodes of the same type
- Pressing Backspace at position 0 joins it with the previous node

When `break_text_node` splits through a mark or annotation, the right-hand occurrence receives an independent attachment node with the same properties. Editing one link or annotation therefore does not change the other. Ranges moved wholly to one side retain their ids. Subtree copying and pasting through `Transaction.build` also detach repeated attachment references in the copied data. These operations do not rewrite attachment references in existing stored documents.

If **any** of those assumptions don't hold, use `kind: 'block'`. Blocks can still have `text` properties with full editing support (typing, formatting, selection) — they just don't participate in split/join.

> **Common mistake:** A quote node with `content` + `author` properties might seem like `kind: 'text'` because both fields are editable text. But splitting a quote into two half-quotes doesn't make sense, and `join_text_node` hard-codes `node.content` — so Backspace in the `author` field would join the wrong property with the previous block and drop the author text. The correct kind is `'block'`.

<details>
<summary>Decision tree for choosing a node kind</summary>

```mermaid
flowchart TD
    Start(["I need a new node type"])
    Q1{"Is it a range applied within text or over child nodes?"}
    Q1a{"Is it part of the content (formatting) rather than metadata?"}
    Q2{"Is it a top-level routable entry point?"}
    Q3{"Is text the node's entire purpose?"}
    Q4{"Does it have exactly one text property named content?"}
    Q5{"Does pressing Enter to split into two nodes make sense?"}

    KindMark["kind: mark e.g. bold, italic, link, section"]
    KindAnnotation["kind: annotation e.g. comment, marker"]
    KindDocument["kind: document e.g. page, article, event"]
    KindBlock["kind: block e.g. image+caption, quote+author, list, nav, embed"]
    KindText["kind: text e.g. paragraph, heading, list_item"]

    Start --> Q1
    Q1 -->|Yes| Q1a
    Q1a -->|Yes| KindMark
    Q1a -->|"No — it's metadata that may overlap"| KindAnnotation
    Q1 -->|No| Q2
    Q2 -->|Yes| KindDocument
    Q2 -->|No| Q3
    Q3 -->|"No — it has non-text properties or children"| KindBlock
    Q3 -->|Yes| Q4
    Q4 -->|"No — multiple text properties"| KindBlock
    Q4 -->|Yes| Q5
    Q5 -->|"No — splitting doesn't make sense"| KindBlock
    Q5 -->|Yes| KindText
```

</details>

Properties of nodes can hold values:

- `string`: A good old JavaScript string. Use optional `values` to restrict it to an ordered set of allowed strings.
- `number`: Just like a number in JavaScript
- `integer`: A number for which Number.isInteger(number) returns true. Optional `min` and `max` bounds are inclusive.
- `boolean`: true or false
- `datetime`: A date/time string parseable by `Date.parse()`
- `string_array`: An array of strings
- `number_array`: An array of numbers
- `integer_array`: An array of integers
- `boolean_array`: An array of booleans
- `text`: Plain text content with marks (bold, italic, link etc.) and annotations (comments etc.). Text values use `{ content: '', marks: [], annotations: [] }`. Set `allow_newlines: true` to let users insert line breaks with Shift+Enter, or `false` to keep content single-line (e.g. for titles).

Or references:

- `node`: References a single node (e.g. an image node can reference a global asset node)
- `node_array`: References a sequence of nodes (e.g. page.body references paragraph and list nodes)

`node_array` properties use `node_types` for the child node types they can contain, plus optional `mark_types` for marks that can wrap ranges of child nodes and optional `annotation_types` for overlay annotations. Optional `min_items` and `max_items` limit how many nodes the array holds (see [Cardinality](#cardinality)).

`node_types` (of a `node` or a `node_array` property) may only list types that are placed as nodes: document, block and text types. Mark and annotation types are applied over ranges and belong in `mark_types` or `annotation_types`; `validate_document_schema` throws when `node_types` lists one.

```js
const document_schema = {
	page: {
		kind: 'document',
		properties: {
			body: {
				type: 'node_array',
				node_types: ['nav', 'paragraph', 'list'],
				mark_types: ['section'],
				annotation_types: ['comment'],
				default_node_type: 'paragraph'
			}
		}
	},
	paragraph: {
		kind: 'text',
		properties: {
			content: {
				type: 'text',
				mark_types: ['strong', 'emphasis', 'link'],
				annotation_types: ['comment'],
				allow_newlines: true
			}
		}
	},
	list_item: {
		kind: 'text',
		properties: {
			content: {
				type: 'text',
				mark_types: ['strong', 'emphasis', 'link'],
				allow_newlines: true
			}
		}
	},
	list: {
		kind: 'block',
		properties: {
			list_items: {
				type: 'node_array',
				node_types: ['list_item'],
				default_node_type: 'list_item'
			}
		}
	},
	nav: {
		kind: 'block',
		properties: {
			nav_items: {
				type: 'node_array',
				node_types: ['nav_item'],
				default_node_type: 'nav_item'
			}
		}
	},
	nav_item: {
		kind: 'block',
		properties: {
			url: { type: 'string' },
			label: { type: 'string' }
		}
	},
	strong: {
		kind: 'mark',
		properties: {}
	},
	emphasis: {
		kind: 'mark',
		properties: {}
	},
	link: {
		kind: 'mark',
		properties: {
			href: { type: 'string' }
		}
	},
	section: {
		kind: 'mark',
		properties: {}
	},
	comment: {
		kind: 'annotation',
		properties: {}
	}
};
```

Mark types are defined as nodes with `kind: 'mark'`, annotation types as nodes with `kind: 'annotation'`. Simple marks like `strong` and `emphasis` have no properties, while marks like `link` can carry data (e.g. `href`). Each `text` or `node_array` property specifies which types are allowed via `mark_types` and `annotation_types` — this lets you control formatting per property (e.g. allow bold and links in body text, but only emphasis in titles). `mark_types` may only reference `kind: 'mark'` node types and `annotation_types` only `kind: 'annotation'` node types.

Wrap the schema in `define_document_schema(...)` to get a schema-typed `Session<typeof document_schema>`, so `session.get(path)` results can be annotated with your own node types (see the `Nodes` helper type in the shared `demo_schema.ts`).

### Cardinality

A `node_array` property can limit how many nodes it holds with `min_items` and `max_items`:

```js
hero: {
	kind: 'block',
	properties: {
		// An optional slot: empty or one node
		media: { type: 'node_array', node_types: ['image', 'video'], max_items: 1 },
		// A required slot: exactly one node
		caption: { type: 'node_array', node_types: ['paragraph'], min_items: 1, max_items: 1 },
		// One to three chips
		chips: { type: 'node_array', node_types: ['chip'], default_node_type: 'chip', min_items: 1, max_items: 3 }
	}
}
```

Every editing operation checks the array's resulting length before it changes anything, and refuses when the result would break the limits:

- `tr.delete_selection()` does not delete nodes below `min_items`. Backspace and Forward Delete at a text node boundary do not join text nodes in an array at its minimum, and the caret stays where it is.
- `tr.insert_nodes()` returns `false` and leaves the transaction (document and `tr.selection`) unchanged when the array would exceed `max_items`. A replace (inserting over selected nodes) is judged on its net result, so the only node of a `min_items: 1, max_items: 1` slot can be swapped. A refused insert leaves the nodes you created for it in the transaction, so check for room first with `can_insert_nodes(tr)` and check the result before you go on, for example before setting a selection in an inserter.
- `break_text_node` and `join_text_node` return `false` before they split or merge; `insert_default_node` returns `false` without running the inserter.
- `BreakTextNodeCommand` and `InsertDefaultNodeCommand` are disabled in a full array.
- A node paste that does not fit falls back to the next ancestor insert caret, as it does for a node type the array does not allow. When no ancestor fits, nothing is pasted and no history entry is added.
- A pasted node brings its own node arrays, and they must keep to their limits in the target schema too. A node whose nested arrays don't fit is not pasted (the ancestor carets are tried the same way).
- Schema defaults leave node arrays empty, so a type with a `min_items` above 0 (such as `hero` above, through its `caption`) needs an inserter in `config.inserters`. `get_default_construction_error` reports it (and so does `check_config_completeness` when the type is the default node type of an array), and `insert_node_of_type` throws without one.
- `tr.fits(path, length)` answers whether the node array at `path` may change to `length` nodes; `fits_cardinality(definition, length, current_length)` does the same for a property definition such as `session.inspect(path)`.

The limits are not checked when a document is loaded, and `tr.set(path, { nodes })` bypasses them: only the editing operations above enforce them. An array that is already out of range can still be edited towards its limits: a change is refused only when it breaks a limit and moves no closer to it, so an empty array with `min_items: 2` can be filled one node at a time, and an array of five nodes with `max_items: 3` can be deleted down to three.

#### Cardinality in the view

A full node array (it holds `max_items` nodes) offers no insertion point: its node gaps have no hit area and its gap markers are hidden, so a click or arrow key can't put a node caret where nothing can be inserted. The one exception is a gap that holds a node selection endpoint (a node caret, or the start or end of a node selection, for example after Escape selected the array's nodes): it keeps its box so the browser never moves the selection out of it, and its marker keeps showing the caret.

The node array element carries two classes you can style:

- `is-full` while the array holds `max_items` nodes (or more)
- `at-min` while it holds `min_items` nodes (or fewer), so it can't lose a node

```css
.chips.at-min .chip-remove {
	display: none;
}
```

Custom gap components get the same information: `system_components.node_gap` and `system_components.node_gap_markers` receive a `full` prop (`true` while the array is full). A custom gap should render no hit area when `full` is set, unless it holds a node selection endpoint; the default `NodeGap` does this with the `.full` class and the rule `.node-gap.full:not(.selection-endpoint) .svedit-selectable { display: none; }`. The default `NodeGapMarkers` hides every marker of a full array except the active one, which carries the caret.

## Document

A document is a plain JavaScript object (POJO) with a `document_id` (the entry point) and a `nodes` object containing all content nodes. The format is the same in all three bindings, so documents can be shared between a Svelte, a React and a Vue application.

Rules:

- All nodes must be reachable from the document node (unreachable nodes are discarded)
- No cyclic references allowed
- Text properties use `{ content: '', marks: [], annotations: [] }`
- Node array properties use `{ nodes: [], marks: [], annotations: [] }`

`validate_document` (called by the `Session` constructor) rejects reference cycles: a node must not contain itself, directly or through its descendants. The error names the cycle, for example `box_a -> box_b -> box_a`. Shared nodes (the same node referenced more than once) are fine. Cycles are checked when a document is loaded and for ops that come from outside the session ([`session.ingest`](#applying-external-changes)), not for transactions: a walk on every transaction would cost O(subtree) on every structural edit. A cycle written by host code through `tr.set` is therefore not caught until the document is loaded again.

### Node IDs

Node IDs uniquely identify nodes inside a document. They are also used whenever one node references another node, for example in `node`, `node_array.nodes`, and mark or annotation `node_id` values.

Because Svedit also uses these IDs in HTML ids, document paths, and CSS selectors, IDs need to follow a simple, safe format:

- It must be a string.
- It must not be empty.
- It must start with a letter (`A-Z`, `a-z`) or underscore (`_`).
- After the first character, it may contain letters, numbers, underscores, or dashes.
- It must not contain Svedit's path separator `__`.
- It must not end with an underscore.

Schema property names follow the same character rules, with two differences: a property name must start with a letter (not an underscore), and it may end with an underscore. `validate_document_schema` rejects a schema that breaks them. Together the rules keep the names Svedit builds from ids and property names distinct (see [Anchor names](#anchor-names)): node `a_` with property `x` and node `a` with property `_x` would otherwise both be named `a___x`.

An id from another system that breaks these rules, such as a DID (`did:plc:ewvi7nxzyoun6zhxrhs64oiz`, where `:` is not allowed here and is no CSS identifier character), has to be mapped by your own code before it enters the document. Svedit does not escape ids.

Valid examples:

```js
'page_1';
'story-hero';
'_temporary_node';
```

Invalid examples:

| ID          | Why invalid                                         |
| ----------- | --------------------------------------------------- |
| `1`         | Not a string                                        |
| `'1'`       | Serialized paths would treat this as an array index |
| `'1_page'`  | Starts with a number                                |
| `'page.1'`  | `.` is not allowed                                  |
| `'page__1'` | `__` is reserved as Svedit's path separator         |
| `'page_'`   | Ends with an underscore                             |

The `doc.nodes` map key must also match the node's own `id`:

```js
nodes: {
	page_1: {
		id: 'page_1',
		type: 'page'
		// ...
	}
}
```

If you provide `config.generate_id`, every generated ID must follow the same rules. Svedit validates generated IDs immediately and throws if the provider returns an invalid value:

```js
const session_config = {
	generate_id: () => `node_${crypto.randomUUID()}`
};
```

Provide your own generator: use short custom-alphabet `nanoid` IDs for local documents, monotonic ULIDs (`ulid`) for sortable/synced IDs, or prefixed UUIDs for globally unique IDs.

Here's an example document:

```js
const doc = {
	document_id: 'page_1',
	nodes: {
		strong_1: {
			id: 'strong_1',
			type: 'strong'
		},
		section_1: {
			id: 'section_1',
			type: 'section'
		},
		nav_item_1: {
			id: 'nav_item_1',
			type: 'nav_item',
			url: '/homepage',
			label: 'Home'
		},
		nav_1: {
			id: 'nav_1',
			type: 'nav',
			nav_items: { nodes: ['nav_item_1'], marks: [], annotations: [] }
		},
		paragraph_1: {
			id: 'paragraph_1',
			type: 'paragraph',
			content: {
				content: 'Hello world.',
				marks: [{ start_offset: 0, end_offset: 5, node_id: 'strong_1' }],
				annotations: []
			}
		},
		list_item_1: {
			id: 'list_item_1',
			type: 'list_item',
			content: { content: 'First list item', marks: [], annotations: [] }
		},
		list_item_2: {
			id: 'list_item_2',
			type: 'list_item',
			content: { content: 'Second list item', marks: [], annotations: [] }
		},
		list_1: {
			id: 'list_1',
			type: 'list',
			list_items: { nodes: ['list_item_1', 'list_item_2'], marks: [], annotations: [] }
		},
		page_1: {
			id: 'page_1',
			type: 'page',
			body: {
				nodes: ['nav_1', 'paragraph_1', 'list_1'],
				marks: [{ start_offset: 1, end_offset: 3, node_id: 'section_1' }],
				annotations: []
			}
		}
	}
};
```

### Marks and annotations

Marks and annotations are regular nodes attached to a range in a property value. Both use the same attachment shape:

```js
{
	start_offset: 0,
	end_offset: 5,
	node_id: 'strong_1'
}
```

They differ in semantics:

- **Marks** are part of the content (bold, italic, link, section). They are mutually exclusive within a property and are rendered in-place by `<TextProperty>`/`<NodeArrayProperty>`.
- **Annotations** are metadata layered over the content (comments, markers). They may overlap marks and each other, and are data-only: Svedit keeps and transforms the data (and adds CSS classes to covered node wrappers), but your app is responsible for interpreting it. Annotation types must not have registered components.

For `text` properties, offsets address character positions in the `content` string:

```js
{
	id: 'paragraph_1',
	type: 'paragraph',
	content: {
		content: 'Hello world.',
		marks: [{ start_offset: 0, end_offset: 5, node_id: 'strong_1' }],
		annotations: [{ start_offset: 3, end_offset: 8, node_id: 'comment_1' }]
	}
}
```

For `node_array` properties, offsets address node positions in the `nodes` array. This lets you wrap a contiguous group of child nodes with the same range model:

```js
{
	id: 'page_1',
	type: 'page',
	body: {
		nodes: ['paragraph_1', 'paragraph_2', 'paragraph_3'],
		marks: [{ start_offset: 1, end_offset: 3, node_id: 'section_1' }],
		annotations: []
	}
}
```

The ranges are half-open: `start_offset` is included, `end_offset` is excluded. Marks must not overlap; annotations may overlap (including same-type annotations created through lower-level APIs).

### Document schema changes

Svedit validates documents against the current schema when you create a `Session`. If you change the schema, you are responsible for migrating existing documents before loading them.

For simple additive changes, defaults can help. When you add a new property, you can call `fill_document_defaults` before creating the session:

```js
import { Session, fill_document_defaults } from 'svedit';

const document_schema = {
	paragraph: {
		kind: 'text',
		properties: {
			layout: {
				type: 'string',
				values: ['image-left', 'image-right', 'stacked'],
				default: 'image-left'
			},
			content: {
				type: 'text',
				allow_newlines: true
			}
		}
	}
};

const migrated_doc = fill_document_defaults(existing_doc, document_schema);
const session = new Session(document_schema, migrated_doc, config);
```

This only fills properties that are missing. Explicit schema `default` values are used when present; otherwise Svedit uses built-in defaults for value types such as strings, numbers, booleans, arrays, `node_array`, and `text`. Constraints such as `values`, `min`, and `max` do not change those defaults, so declare an explicit `default` when the built-in value would be invalid. Existing values are preserved, and the original document object is not mutated.

Defaults make it safe to add new defaultable properties, but they are not a replacement for real document migrations. If you rename a property, remove a property, split one property into several, change node types, or need to transform existing data, write your own migration first and use `fill_document_defaults` only as a helper where appropriate.

`tr.create` and `tr.build` also fill omitted defaults for newly-created nodes. For document migrations, declare explicit defaults whenever the built-in type default is not the value you want. Do not rely on default filling for schema changes that need a real migration.

## Config

Documents need a config object that tells Svedit how to render and manipulate your content. See the full example in `demo_config.ts` of each demo ([Svelte](packages/svelte/src/routes/demo_config.ts), [React](packages/react/src/routes/demo_config.ts), [Vue](packages/vue/src/routes/demo_config.ts)).

```js
const session_config = {
	// ID generator for creating new nodes. The stock nanoid alphabet can
	// produce ids Svedit rejects (see "Node IDs"); the demos use letters only.
	generate_id: () => nanoid(),

	// User-land overlays and optional system component overrides
	system_components: { overlays: Overlays, node_gap_tools: GapInsertTool },

	// Map node types to components of your framework
	node_components: { page: Page, paragraph: Paragraph, story: Story, list: List, strong: Strong, ... },

	// Optional: functions that create and insert new nodes, for types where
	// schema defaults are not enough
	inserters: {
		paragraph: (tr, content = { content: '', marks: [], annotations: [] }) => {
			// Refuse without creating a node when the array is full (max_items)
			if (!can_insert_nodes(tr)) return false;
			const paragraph_id = tr.generate_id();
			tr.create({ id: paragraph_id, type: 'paragraph', content });
			if (tr.insert_nodes([paragraph_id]) === false) return false;
			// insert_nodes leaves a node selection after the new node: put the caret into it
			tr.set_selection({
				type: 'text',
				path: [...tr.selection.path, tr.selection.focus_offset - 1, 'content'],
				anchor_offset: 0,
				focus_offset: 0
			});
		}
	},

	// Returns { commands, keymap } for the editor instance
	create_commands_and_keymap: (context) => { ... },

	// Optional: handle media paste events
	handle_media_paste: async (session, pasted_media) => { ... }
};
```

**Key config options:**

- **`generate_id`** - Function that generates unique IDs for new nodes (defaults to `node_${crypto.randomUUID()}`)
- **`node_components`** - Maps each node type from your schema to a component (a Svelte component, a React component or a Vue component, depending on the binding)
- **`system_components`** - Optional overrides for internal editor components and a slot for your own overlays:

  - `overlays` — A component rendered inside `<Svedit>` but outside the content canvas. Use it to add floating UI like link editors, image toolbars, or annotation popovers that appear near the current selection. Nodes and their properties carry an anchor name while they hold or contain the selection, or are near the viewport, so overlays can attach to the selection with CSS anchor positioning: `node_anchor_name(session, path)` and `property_anchor_name(session, path)` return the names (see [Anchor names](#anchor-names)) (a node component can move its node's name to a descendant, see [Moving a node's anchor](#moving-a-nodes-anchor)). See `Overlays` in the demos ([Svelte](packages/svelte/src/routes/components/Overlays.svelte), [React](packages/react/src/routes/components/Overlays.tsx), [Vue](packages/vue/src/routes/components/Overlays.vue)).

    `.svedit` is `position: relative`, so it is the containing block of everything rendered inside it, your overlays included. Absolutely positioned overlays resolve percentage insets and `position-try` / `position-area` fallbacks against the editor's box, not the viewport, and in a scrolling pane they scroll with the content. `.svedit` does not create a stacking context, so an overlay's `z-index` still competes with the rest of your page. Use `position: fixed` for an overlay that should be placed relative to the viewport.

  - `node_gap`, `node_gap_markers`, `node_selection_markers` — Override the default system components if you need custom visuals for node gaps or selection indicators. See also [Mastering contenteditable](#mastering-contenteditable). Both gap components receive a `full` prop while the array is full (see [Cardinality in the view](#cardinality-in-the-view)). A gap that holds an endpoint of a node selection carries the class `selection-endpoint` and keeps a 0×0 box even while culled, because the browser moves a selection endpoint out of a `display: none` element on the next drag or shift+click. A custom `node_gap` that culls must keep such a gap rendered (a 0×0 box is enough). In Svelte and Vue a custom gap finds the array's node selection in the `node_array_meta` context (`node_selection`); React passes `is_selection_endpoint` as a prop. A custom gap or marker also registers its element with the editor, the way the default components do (`register_gap` and `register_marker` on the editor context's `dom_index`): the selection mapping finds a gap through that registration, and by the classes `node-gap` and `gap-marker`.
  - `node_gap_tools` — A component rendered inside the active node gap marker, next to the caret. Use it for gap-scoped tools like an insert button: it inherits the `--row` orientation variable from the node array, and it appears and disappears together with the caret. Receives `{ path, offset, is_first, is_last }` (see the `NodeGapToolsProps` type). The marker has `pointer-events: none`, so interactive tools must set `pointer-events: auto`. See `GapInsertTool` in the demos.

- **`inserters`** - Optional functions that create blank nodes of a type and set up the selection. A type without an inserter is built from its schema defaults (`insert_node_of_type`): a text node gets the caret at its start, any other node is left selected. Write an inserter only when defaults are not enough, for example to seed a container with a first child or to put the caret somewhere else. An inserter is called with `(tr, content?)` at a node selection; it may return `false` to refuse, and should then leave the transaction unchanged (check `can_insert_nodes(tr)` before creating nodes, and the result of `tr.insert_nodes`). `insert_default_node`, `break_text_node` and `insert_node_of_type` all go through it. Without an inserter, `break_text_node` splits only into a text node: if the array's default type is not a text node, the break returns `false`, because the text after the caret would have nowhere to go. A type that schema defaults can't build (for example a `node` property or a `datetime` without a `default`) needs an inserter; inserting it without one throws an error naming `config.inserters['<type>']`, before anything changes. Use `is_node_type_insertable(schema, config, type)` to show insert UI only for types that can be inserted, and [`check_config_completeness`](#checking-a-config-for-completeness) to find types that need one.
- **`create_commands_and_keymap`** - Factory function that creates commands and keybindings for an editor instance
- **`handle_media_paste(session, pasted_media)`** - Optional handler for pasted files. You can upload/process files, replace an existing media property, or return a node payload to insert new content. (`handle_image_paste` is still accepted as a legacy alias.)
- **`handle_property_deletion(tr, path)`** - Optional handler called when deleting/cutting a property selection. Use it to define app-specific reset behavior on the transaction (for example clearing an image property or resetting a referenced media node).
- **`html_paste`**, **`mark_html_exporters`**, **`html_exporters`** - Rich-text import and export, see below.
- **`view_classes`** - Viewport visibility classes. Every node element gets `.in-view`, `.seen`, `.fully-in-view`, `.visible-top`, `.visible-bottom` toggled as it scrolls through the viewport. Useful for scrollytelling and reveal animations driven from CSS. **On by default**. Set `view_classes: false` to opt out — saves ~5 classList ops per IO entry (measurable scroll-FPS win at 200+ nodes) and reduces the IntersectionObserver work during scroll. Disable if your app doesn't read these classes from CSS.
- **`visibility_culling`** - Gates the anchor positioning of node gaps and markers, and the anchor names of nodes, their properties and node arrays, by viewport proximity (an overscan IntersectionObserver), in all three bindings. Nodes holding, containing or surrounding the selection, and the first two nodes of each array, keep their names wherever they are. **On by default**. `visibility_culling: false` names every node and positions every gap; it is intended for debugging only: it makes anchor positioning O(N) over every node in the document, and large documents can become unresponsive without it.
- **`hold_dev_reloads`** - Set to `false` to let Vite hot reload a session that has edits in development (see [Edits survive code changes in development](#edits-survive-code-changes-in-development)). Held by default.
- **`node_gap_class(path, offset, session)`** - Optional. Returns extra classes for a node gap marker, so you can style some gaps differently, such as the ones at the boundaries of a range. Svedit calls it for every rendered marker with the node array's path and the gap's offset (`0` before the first node, the node count after the last). Session state it reads keeps the classes current. Style the marked gaps with CSS, for example with the `--node-caret-gap-color` variable:

  ```js
  // Mark the gaps where a node array mark, such as a section, starts or ends
  node_gap_class: (path, offset, session) => {
  	const { marks } = session.get(path);
  	return marks.some((m) => m.start_offset === offset || m.end_offset === offset)
  		? 'range-boundary'
  		: undefined;
  };
  ```

  ```css
  .range-boundary {
  	--node-caret-gap-color: var(--editing);
  }
  ```

The config is accessible throughout your app via `session.config`.

### Checking a config for completeness

`check_config_completeness(schema, config)` returns a list of warnings, each with a fix hint, and never throws:

- a node type that renders as a node (a document type, or a type listed in some `node_types`) has no entry in `config.node_components`, so it would render as `UnknownNode`;
- a type is not reachable from any document type through `node_types`, `mark_types` or `annotation_types`, so it can never appear or be applied;
- the default node type of a node array can be built neither by `config.inserters[type]` nor from schema defaults, so inserting it (Enter) fails. One warning per type names every array that uses it.

Svedit does not call it for you. Assert it in a test, or call it in a dev-only startup check of your app:

```ts
import { check_config_completeness } from 'svedit'; // or '@svedit/react', '@svedit/vue'

expect(check_config_completeness(document_schema, app_config)).toEqual([]);
```

Related helpers:

- `validate_config_components(schema, config)` - The check the `Session` runs itself (an annotation type must not have a component); throws.
- `is_node_type_insertable(schema, config, type)` - True when the config has an inserter for the type or schema defaults build a valid node of it. Room in a particular array is a separate check (`can_insert_nodes`).
- `get_default_construction_error(schema, type)` - Why schema defaults can't build a valid node of the type, or `null` when they can.

### Adding a node type

A new node type touches the schema, one component per binding you ship, and only optionally the rest of the config:

1. **Schema.** Add the type with its `kind` (see [Choosing between `text` and `block`](#choosing-between-text-and-block)) and properties. Give properties an explicit `default` where the built-in one would be invalid.
2. **Placement.** Add the type to the `node_types` of every node array (or `node` property) that may hold it. Set `default_node_type` there if Enter should create it.
3. **Component.** Write a node component that wraps its content in `<Node>` (see [Node components](#node-components)) and register it in `config.node_components`.
4. **Inserter, only if needed.** Without one, the node is built from schema defaults. Add `config.inserters[type]` when it needs a first child, a different selection, or a property that has no usable default. Check for room with `can_insert_nodes(tr)` and return `false` when there is none.
5. **Optional extras.** An `html_paste` mapping for pasted HTML, an `html_exporters` entry for copied rich text, and commands or keymap entries in `create_commands_and_keymap`.
6. **Check.** `check_config_completeness(schema, config)` returns no warnings once the type renders, is reachable and can be inserted.

### Importing pasted HTML

Set `config.html_paste` to enable external HTML import. Without it, paste keeps its
existing plain-text behavior. Native Svedit clipboard data and media paste keep
their existing paths and bypass this importer.

```ts
import type { HtmlPasteConfig } from 'svedit';

const html_paste: HtmlPasteConfig = {
	blocks: {
		p: { type: 'paragraph', text_property: 'content' },
		h1: { type: 'heading1', text_property: 'content' },
		h2: { type: 'heading2', text_property: 'content' }
	},
	marks: {
		bold: { type: 'strong' },
		link: ({ href }) => ({ type: 'link', properties: { href } })
	}
};

const config = { /* other configuration */ html_paste };
```

Use your app's schema names (the demo uses `heading_1`, for example). Blocks accept
`p` and `h1` through `h6`. Each mapping names a text node type and its text property.
A block mapping can also be a synchronous factory returning the same descriptor,
with extra node properties, or `null` to use the destination's default text node:

```ts
h1: ({ tag }) => ({
	type: 'heading',
	text_property: 'content',
	properties: { level: Number(tag.slice(1)) }
});
```

`<strong>` and `<b>` use the `bold` mapping. Link factories receive the decoded,
trimmed `href`; they may return `null` to discard link formatting. The importer
accepts HTTP(S), mailto, tel, and relative links, and drops unsafe schemes.
Mappings describe data; they should not mutate the session. Svedit creates IDs
and fills schema defaults through its normal insertion transaction.

Map HTML lists separately because they contain an array of text nodes:

```ts
html_paste.lists = {
	ul: {
		type: 'list',
		children_property: 'list_items',
		item: { type: 'list_item', text_property: 'content' },
		properties: { layout: 'square' }
	},
	ol: {
		type: 'list',
		children_property: 'list_items',
		item: { type: 'list_item', text_property: 'content' },
		properties: { layout: 'decimal' }
	}
};
```

All type and property names come from your schema. Nested HTML lists flatten into
one list in item order, using the outer list's mapping. An item with multiple
paragraphs becomes one text node. Unmapped or disallowed lists fall back to the
destination's default text nodes; text fields receive flattened list text.

If a destination requires a containing block, configure an optional wrapper:

```ts
html_paste.wrapper = { type: 'prose', children_property: 'body' };
```

The wrapper is used only when blocks cannot be mapped directly to the destination
and the destination allows its type. Its `children_property` must be a node array;
blocks are mapped against that property's allowed node types. Wrapper mappings
also accept `properties` for schema-specific defaults.

Import respects the destination's allowed node and mark types. Unmapped or
disallowed headings fall back to its default text node; unsupported marks keep
their text. Marks are exclusive in Svedit, so a supported link takes precedence
over bold where they overlap. Existing active-mark insertion behavior still applies.

At a node caret, HTML blocks become nodes. A single text block pasted into text
retains the destination node type. A configured list follows the node insertion
path, even when it contains only one item. Multiple blocks pasted into a text node
follow the existing multi-paragraph behavior: insert nodes after that node without splitting
or replacing its text. In block fields such as titles and captions, blocks are
joined with blank lines, or spaces when `allow_newlines` is false.

The importer recognizes semantic tags, common block wrappers, entities and
`<br>`. Unsupported containers retain their text but do not import table
structure, images, or CSS formatting. Lists retain structure when a list mapping
is configured. Script/style content is ignored. Empty or
unusable HTML, and mapping errors, fall back to the existing plain-text path.

### Exporting copied rich text

Copy and cut include both the embedded `data-svedit` payload and readable HTML.
Configure `mark_html_exporters` to map your schema's marks to HTML. Unknown marks
keep their text; data-only annotations remain in the native payload.

```ts
import { export_text_html, escape_html, safe_html_href } from 'svedit';
import type { MarkHtmlExporter } from 'svedit';

const mark_html_exporters = {
	strong: (_node, content) => `<strong>${content}</strong>`,
	link: (node, content) => {
		const href = safe_html_href(node.href || '');
		return href ? `<a href="${escape_html(href)}">${content}</a>` : content;
	}
} satisfies Record<string, MarkHtmlExporter>;

const config = {
	mark_html_exporters,
	html_exporters: {
		paragraph: (node, session) => `<p>${export_text_html(node.content, session)}</p>`,
		heading1: (node, session) => `<h1>${export_text_html(node.content, session)}</h1>`
	}
};
```

Text selections and the default node exporter use this automatically. Existing
custom `html_exporters` should call `export_text_html` for their text properties,
as above. The helper escapes text, preserves line breaks with `<br>`, and uses
Svedit's grapheme offsets. Mark exporters receive already escaped inline HTML;
only attribute values need escaping. Import and export mappings are separate
because import factories cannot be reliably reversed.

## Session

The `Session` class manages your content graph, selection state, and history. The framework-free implementation lives in [`packages/core/src/lib/Session.ts`](packages/core/src/lib/Session.ts); each binding exports a `Session` subclass that plugs in its reactivity (see [Framework differences at a glance](#framework-differences-at-a-glance)).

### Immutable state

Document content (`session.doc`) and selection (`session.selection`) are **immutable** with **copy-on-write** semantics. When a change is made, only the modified parts are copied — unchanged nodes keep their original references. State is held in plain fields and reassigned rather than mutated, so there are no deep reactive proxies and `console.log(session.get(some_node_id))` gives you a readable plain object. Every reassignment notifies the session's subscribers, which is how the bindings know what to re-render.

Two rules follow from this for application code. Treat everything you read from the session as read-only: to change a value, make a transaction. And apply a transaction to the document it was created from: `session.tr` snapshots the current document, so create the transaction right before you use it. Applying a transaction after another change (an apply, undo, redo or a doc assignment) throws instead of silently overwriting that change. Values you pass to `tr.set` and `tr.create` are copied, so you may reuse or mutate your own objects afterwards.

The properties the bindings rely on are listed in [`packages/core/CLAUDE.md`](packages/core/CLAUDE.md) and pinned by [`packages/core/src/test/invariants.test.ts`](packages/core/src/test/invariants.test.ts).

### Creating a session

```js
import { Session } from 'svedit';

const session = new Session(schema, doc, config);
```

Import `Session` from the binding you use (`svedit`, `@svedit/react` or `@svedit/vue`), not from `@svedit/core`: the binding's subclass is what installs the framework's reactivity.

### Reading the graph

```js
session.get(['page_1', 'body']); // => { nodes: ['nav_1', 'paragraph_1', 'list_1'], marks: [], annotations: [] }
session.get(['nav_1']); // => { id: 'nav_1', type: 'nav', ... }
session.get('nav_1'); // => shorthand for above (single node ID)
session.inspect(['page_1', 'body']); // => { kind: 'property', type: 'node_array', node_types: [...] }
session.kind(node); // => 'text', 'block', 'mark', or 'annotation'
```

### Selection and state

```js
session.selection; // Current selection (text, node, or property)
session.selected_node; // The currently selected node (derived)
session.selected_marks; // Mark records touched by the current selection (derived)
session.active_mark; // The selected mark record when exactly one mark is touched, otherwise null
session.selected_annotations; // Annotation records touched by the current selection (derived)
session.active_annotation; // The selected annotation record when exactly one annotation is touched, otherwise null
session.can_insert('paragraph'); // Check if node type can be inserted
session.available_mark_types; // Mark types allowed at current selection (derived)
session.available_annotation_types; // Annotation types allowed at current selection (derived)
```

Derived values are memoized per session change and remember which fields they read, so they are cheap to read from templates and commands.

#### Native selection as source of truth

Every selection that can exist in Svedit must have a DOM representation. This is a core design decision: the browser's native selection determines where the selection is, and `session.selection` is derived from it — not the other way around. If the DOM selection stops being the source of truth, selection mapping becomes ambiguous and Svedit loses the simplicity and determinism that the editor is built on.

This applies to all selection types:

- Text selections are native selections inside a `text` property.
- Node selections are native selections whose anchor and focus land inside the selected node range.
- Property selections are native selections inside the DOM representation of that property.

For example, a multi-node selection is still represented as a native browser selection that starts somewhere inside one node and ends somewhere inside another. Svedit maps that DOM selection to an internal node selection, hides the browser's visual selection, and renders `NodeSelectionMarkers` instead. The native selection remains in the DOM behind the scenes because `contenteditable` still needs it to do its job: pressing an arrow key should move the cursor from the current focus point to the closest valid next position, and Shift+Arrow should expand the selection from that same focus point. Without a native selection rendered at all times, the browser has no reliable starting point for cursor movement, selection expansion, or other editing behavior.

### Making changes

```js
const tr = session.tr; // Create a transaction
tr.set(['nav_1', 'label'], 'Home');
tr.insert_nodes(['new_node_id']);
session.apply(tr); // Apply the transaction
```

#### Batching history entries

By default, every `session.apply(tr)` creates a new undo/redo entry. Pass `{ batch: true }` to merge the transaction into the previous history entry instead — useful for continuous interactions like typing or dragging, where you want the entire gesture to undo as one step.

```js
session.apply(tr, { batch: true });
```

Batched transactions merge into the current history entry as long as they arrive within a 1-second window of the batch start. After 1 second of inactivity, the next `apply` starts a fresh entry. To force a new entry immediately (e.g. on pointer up), reset the batch timer:

```js
session.last_batch_started = undefined;
```

Contiguous typing in one text property is stored as one op: each keystroke's `splice` merges into the previous one, so a typing burst of any length holds a single op and its inverse in the history. Change events (`session.on_change`) still report every keystroke with its own op.

#### Splice ops

History entries and change events can contain `splice` ops besides `create`, `delete` and `set`:

```text
['splice', [node_id, property], start, delete_count, text]
// A lossy inverse (the deletion removed or cut a mark or annotation)
// carries the previous ranges, restored as given
['splice', [node_id, property], start, delete_count, text, { marks, annotations }]
```

Offsets and `delete_count` are grapheme clusters. When an edit merges clusters across its edges (a combining accent, a Thai or Indic vowel sign typed after a letter, LF typed after CR, a regional indicator next to a flag), grapheme offsets can't describe it exactly, so that edit is recorded as a whole-value `set` instead. `apply_ops` replays splice ops, and `op_node_id` returns the edited node's id. A splice inverse is relative to the content it was recorded against, so undo after assigning `session.doc` (which keeps the history) can produce wrong text; clear `session.history` when you replace the document. Splice ops depend on grapheme segmentation, which can differ slightly between browsers and Unicode versions: keep that in mind before you persist ops or send them to other clients.

### History

```js
session.can_undo; // Boolean (derived)
session.can_redo; // Boolean (derived)
session.undo();
session.redo();
```

### Observing document changes

`session.on_change(listener)` calls the listener with every committed document change, for autosave, op logs, devtools or sync. It returns a function that removes the listener.

```js
const stop = session.on_change(({ ops, inverse_ops, origin }) => {
	// origin is 'transaction', 'undo', 'redo', or the origin of an ingest
	save_ops(ops);
});
```

- `ops` are the operations applied to the document, in order. `inverse_ops[i]` reverts `ops[i]`, so applying `inverse_ops` in reverse order reverts the change.
- Every `session.apply()` with ops sends one event, also while batching merges typing into one history entry. Undo and redo send events too, with their own ops and inverse ops. Ingested changes send events with `inverse_ops: []` (see [Applying external changes](#applying-external-changes)).
- Transactions without ops (selection changes) send no event. Assigning `session.doc = ...` sends no event either: it replaces the document outside the op stream, so an observer that mirrors the document must take a new snapshot.
- Listeners run synchronously once the change is fully applied: document, selection, history and framework state are current. When the session is changed inside `session.store.batch(...)`, events wait until the outermost batch ends. A listener may apply a transaction itself; its event is queued, so every listener receives the changes in commit order.
- A listener that throws is logged with `console.error`; the change and the other listeners are not affected.
- The event shares its arrays and values with the history. Treat it as read-only, like everything you read from the session.
- `subscribe` and `on_change` serve different purposes: `subscribe` reports which keys changed, for rendering; `on_change` reports the ops, for persistence and sync. Don't render from `on_change`.

Listeners run inside the call that changed the session. If you apply transactions inside a Svelte `$effect` or a Vue `watchEffect`, a listener that reads session getters (`session.doc`, `session.to_json()`) subscribes that effect to them. Read what you need from the event, or wrap the reads in the framework's `untrack`.

<details open>
<summary>Svelte</summary>

```svelte
<script>
	$effect(() => session.on_change((change) => save_ops(change.ops)));
</script>
```

</details>

<details>
<summary>React</summary>

```tsx
useEffect(() => session.on_change((change) => save_ops(change.ops)), [session]);
```

</details>

<details>
<summary>Vue</summary>

```ts
import { onScopeDispose } from 'vue';

onScopeDispose(session.on_change((change) => save_ops(change.ops)));
```

</details>

### Limiting history

By default the history keeps every entry. `history_limit` caps the number of undo steps; the oldest entries are removed and handed to `on_history_spill`, oldest first, for example to persist a version history:

```js
const session = new Session(schema, doc, config, {
	history_limit: 200,
	on_history_spill: (entries) => append_to_version_log(entries)
});
```

- `history_limit` must be a positive integer or `Infinity` (the default); anything else throws.
- Only a new entry can exceed the limit. Batched typing that merges into the newest entry never spills, and the undone redo tail is discarded when a new entry is added, not spilled. So spilled entries are always applied steps that undo can no longer reach.
- `on_history_spill` runs after the apply that removed the entries has finished, like `on_change` listeners. If it throws, the error is logged and the apply is not affected.
- Entries are never changed after they are recorded (`HistoryEntry` type). Treat them as read-only.
- With a limit, `can_undo` no longer tells whether the document differs from the loaded one: after a spill you can undo to the bottom of the window while the document still has changes. The [Detecting unsaved changes](#detecting-unsaved-changes) recipe should compare documents instead of using `can_undo` when you set a limit.

### Replaying history

`apply_ops(doc, ops)` applies ops to a document and returns a new document; the input and the ops are left untouched. It throws for an op type it doesn't know, and it does not validate the result (use `validate_document` for ops from an untrusted source).

Spilled entries plus the retained history rebuild any version from the document the session was created with, as long as every change went through the history:

```js
import { apply_ops } from 'svedit'; // or '@svedit/react', '@svedit/vue'

const base = doc; // the document passed to the Session constructor
const spilled = []; // filled by on_history_spill
const applied = session.history.slice(0, session.history_index + 1); // without the redo tail
const ops = [...spilled, ...applied].flatMap((entry) => entry.ops);
const head = apply_ops(base, ops); // equals session.doc
```

- The base is the document passed to the constructor, not `session.to_json()`: `to_json()` drops unreachable nodes, so later ops can replay differently on it.
- Leave out the undone entries: `session.history` still holds the redo tail after an undo, so use `history.slice(0, history_index + 1)`.
- To rewind one entry, apply its `inverse_ops` in reverse order: `apply_ops(doc, [...entry.inverse_ops].reverse())`.

`op_node_id(op)` returns the id of the node an op addresses, for example to filter history entries by node in your own code.

**Replay and spill caveats.** Only changes recorded in the history reach a spill. These are in no spill and no history entry:

- changes made outside the history: assigning `session.doc = ...` replaces the document, and from then on that document is the new base;
- ingested ops (`session.ingest`): they never enter the history and have no inverse ops;
- history entries dropped by the ingest conflict policy, or because they no longer applied on undo or redo (see below): they are discarded, not passed to `on_history_spill`.

So once a session receives ingested changes, a snapshot plus spills can no longer rebuild its past versions. Record the `on_change` events of every origin if you need that.

### Undo and redo after the document changed elsewhere

Undo and redo replay ops that were recorded against the document as it was then. When the document has changed outside the history since (an assignment to `session.doc`, or changes from another client), an entry may no longer apply: a splice may point past the end of a shortened text, or an inverse may reference a node that is gone.

Before replaying, the session checks every op against the current document and validates the result on a draft, with the same checks as `session.ingest`: the touched nodes, reference cycles and nodes left unreferenced. So an entry whose replay would nest a block inside itself after a peer moved it is dropped, not sent to peers that would reject it. Nothing is swapped when that fails. Instead, the entry is dropped with a console warning, together with every entry behind it: every older entry for undo, every later entry for redo, because history is linear. `undo()` and `redo()` then return `undefined`, and no change event is sent.

When the ops still apply but the stored selection no longer fits the document, the ops are replayed and the selection is cleared.

### Applying external changes

Changes that come from outside the session (another tab, a sync layer, a peer, an agent working headless with `@svedit/core`) go through `session.ingest(ops, { origin })`. Don't assign `session.doc = next_doc` for them: that skips validation, leaves the selection where it was (possibly pointing at a node that is gone) and leaves the undo history stale.

```js
socket.on('ops', (ops) => {
	session.ingest(ops, { origin: 'peer' });
});
```

What `ingest` does:

- Checks every op before anything is applied, and validates the result on a copy (see [Checking ops from outside the session](#checking-ops-from-outside-the-session)). An invalid ingest throws and changes nothing.
- Copies the ops, so the caller's objects never end up in the document.
- Moves the selection with the content (see [How the selection follows external changes](#how-the-selection-follows-external-changes)).
- Keeps the ops out of the undo history, so undo reverts only the user's own edits. A local history entry that touched a node the ingested ops touched can no longer be undone safely: that entry and every older one are dropped, and so are redo entries from the first such one on. Dropped entries are discarded; they are not handed to `on_history_spill`. Entries that are kept get their stored selections moved like the current selection. A typing batch stays open unless its entry was dropped.
- Calls `on_change` listeners with the ops, `inverse_ops: []` and the origin (`'external'` by default). `'transaction'`, `'undo'` and `'redo'` are reserved for the session's own changes.
- Makes any transaction created before it stale: applying it throws "Transaction is stale". Code that keeps `session.tr` across an `await` has to create a new one after the await.

Things to keep in mind:

- **Echo.** A host that sends local changes to others should forward only `'transaction'`, `'undo'` and `'redo'` events, or it sends ingested ops back to where they came from.
  ```js
  session.on_change((change) => {
  	if (['transaction', 'undo', 'redo'].includes(change.origin)) socket.emit('ops', change.ops);
  });
  ```
- **Undoable changes.** A version restore the user asks for, or an agent acting on the user's request, should be an `apply` of a transaction, so the user can undo it. `ingest` is for changes the user did not make.
- **Batching.** Each ingest copies the node map once and checks the history, so batch remote ops (for example once per animation frame) instead of ingesting them one by one.
- **Composition during ingest.** While the user composes text with an input method (CJK input, dead keys, and on Android often ordinary typing), queue ingests and apply them when the composition ends. The editor does not rebase a running composition. The editor context's `is_composing` tells you when to queue.
- **Unsaved changes.** `session.doc !== last_saved_doc` also turns true after an ingest.
- **UI state.** UI that holds a path or selection across user interaction (a popover, a dialog) should read it again after an ingest.
- **Version history.** Ingested ops are not in any spill, see [Replay and spill caveats](#replaying-history).
- **Dev reload hold.** The [dev reload hold](#edits-survive-code-changes-in-development) counts history entries as edits. A session changed only by ingested ops, or whose local entries an ingest dropped, counts as unedited there, and a dev reload is not held although its changes may be unsaved.

#### How the selection follows external changes

The local selection is mapped onto the new document instead of being kept by path:

- Paths follow node ids, not indices. A block inserted, deleted or moved above the caret leaves the caret in its own block. A shared node that appears more than once in an array is followed by its occurrence (first, second, ...). A `node` property on the way must still point to the same node.
- Text offsets follow splices on the selected text. A foreign insert exactly at the caret lands after the caret. Each end of a text range follows the same rule, so text inserted at the start of a range becomes part of it, and text inserted at its end stays outside. Text deleted around the caret moves it to where the deletion started. A whole-value `set` of the selected text is mapped by the unchanged start and end of the text. Offsets count grapheme clusters, and a combining mark or vowel sign that merges into the character next to the caret does not shift it.
- A node selection follows the blocks it covers: it shifts, shrinks when some of them are deleted, and grows when a block is inserted between them. A collapsed gap caret stays before the block after it (or after the block before it, when that one is gone), so a block inserted at the caret lands before the caret.
- The selection is cleared when its node, or a node on the way to it, is gone.
- When nothing the selection depends on changed, `session.selection` keeps the same object, so remote edits elsewhere do not notify selection subscribers.

#### Ingested changes and the viewport

Changes applied with `session.ingest` never scroll the editor. When a peer or an agent changes the document while the canvas has focus, the selection follows its nodes, but Svedit does not bring the caret back into view: a user who scrolled away to read stays where they are, even when a peer types before their caret. Only the user's own moves (typing, commands, undo and redo, setting `session.selection`) reveal the selection.

An ingest that leaves the selection where it was does not touch the native selection either, so a remote edit elsewhere in the document does not interrupt a drag selection or the selection handles on touch devices. When the ingest moved the selection, Svedit writes the new position without scrolling.

Svedit tells these cases apart with `session.on_change` and the change origin: any origin other than `'transaction'`, `'undo'` and `'redo'` counts as an ingest. A selection set by your own code after an ingest (for example in an `on_change` listener) is treated as a local move and is revealed.

#### Checking ops from outside the session

Ops passed to `ingest` are checked before they touch the session's document, and the result is validated before it is swapped in:

- Each op is checked against the document as the ops before it left it: a known type and shape, an existing target node, no change of a node id, no `set` of a property the schema does not define, no `create` over an existing id, no `delete` of a missing node or of the document node, and splices within the text.
- The touched nodes are validated as for a transaction, including nodes that still reference deleted nodes.
- No reference cycle may run through a created node or a changed reference.
- No node held through a `node` property or a node array entry may lose its last reference without being deleted in the same ops. A transaction deletes such nodes itself, so the ops of a transaction always pass; hand-written ops must include the deletes. Payload nodes of marks and annotations are exempt, because a transaction's `set` of a text drops them without deleting them. Nodes that ops create without referencing them are not rejected either; `to_json` drops unreferenced nodes.

Reference cycles are checked when a document is loaded and for ingested ops, not for transactions (see [Document](#document)).

### Detecting unsaved changes

Because document state is immutable, you can detect unsaved changes by comparing references. When a change is made, `session.doc` gets a new reference — unchanged documents keep the same reference. This works because of Svedit's copy-on-write strategy: only modified parts of the document are copied, so reference equality is a reliable and efficient way to detect changes. You can use `has_unsaved_changes` to show/hide a save button, display a dirty indicator, or warn before navigating away.

<details open>
<summary>Svelte</summary>

```js
let last_saved_doc = $state(null);
let has_unsaved_changes = $derived.by(() => {
	if (!last_saved_doc) {
		// No save yet — use undo history as indicator
		return session.can_undo;
	} else {
		// Compare current doc reference against last saved
		return last_saved_doc !== session.doc;
	}
});

function save() {
	// ... save to server ...
	last_saved_doc = session.doc;
}
```

</details>

<details>
<summary>React</summary>

```jsx
import { useState } from 'react';
import { useVersion } from '@svedit/react';

function SaveButton({ session }) {
	const [last_saved_doc, set_last_saved_doc] = useState(null);
	// Re-render on every session change
	useVersion(session);
	const has_unsaved_changes = last_saved_doc
		? // Compare current doc reference against last saved
			last_saved_doc !== session.doc
		: // No save yet — use undo history as indicator
			session.can_undo;

	function save() {
		// ... save to server ...
		set_last_saved_doc(session.doc);
	}

	return (
		<button disabled={!has_unsaved_changes} onClick={save}>
			Save
		</button>
	);
}
```

</details>

<details>
<summary>Vue</summary>

```js
import { computed, shallowRef } from 'vue';

const last_saved_doc = shallowRef(null);
const has_unsaved_changes = computed(() => {
	if (!last_saved_doc.value) {
		// No save yet — use undo history as indicator
		return session.can_undo;
	} else {
		// Compare current doc reference against last saved
		return last_saved_doc.value !== session.doc;
	}
});

function save() {
	// ... save to server ...
	last_saved_doc.value = session.doc;
}
```

</details>

The `can_undo` fallback before the first save assumes the history reaches back to the loaded document. With a [`history_limit`](#limiting-history), or once [ingested changes](#applying-external-changes) dropped local entries, compare `session.doc` with the document you loaded instead.

### Edits survive code changes in development

In `vite dev`, saving a code file makes Vite swap modules or reload the page, and an open editor would lose its document. So while an editor's session has edits (its history is not empty), the editor holds these updates:

- JavaScript and component updates are not applied, and an "Updated · Reload" button appears at the top of the page. Click it to load the new code (the edits are lost then, so save first).
- Stylesheet updates still apply.
- Full reloads (for example `index.html`, `app.html` or a Vite config change) and the automatic reload after a dev server restart are held too.
- Once one update was held, the page runs outdated code, so it keeps holding every later update until you reload, even after the editor unmounts.
- A compile error still shows Vite's error overlay. When you fix it, the page does not reload.

Sessions without edits hot reload as usual. The Svelte, React and Vue editors all do this, with no setup; it also works when the app installs Svedit from npm and Vite pre-bundles `@svedit/core`. In production builds Vite removes `import.meta.hot`, so none of it ships.

To turn it off for a session, set `hold_dev_reloads: false` in its config:

```js
const session = new Session(document_schema, doc, { ...config, hold_dev_reloads: false });
```

Known limits:

- "Has edits" means `session.history.length > 0`. It knows nothing about saves: an app that autosaves is still held after its first edit, and changes made by assigning `session.doc` (no history entry) are not protected. Undoing everything still holds, because the redo stack keeps the edits.
- Ingested changes are not history entries: a session changed only by `session.ingest` is not held, and if an ingest drops the local history (the conflict policy), the hold is released while the local edits may still be unsaved.
- Only self-accepting styles apply while holding (plain `.css` files, Svelte component styles, Vue scoped styles). An edit to a CSS module or a Vue `<style module>` updates through its JavaScript importer, so it is held.
- Any lost connection to the dev server (a restart, a sleeping laptop, a network blip, or the `pnpm dev:site` front server restarting) holds the page, and Vite then applies no further updates, CSS included, until you reload.
- SvelteKit reloads on its own when the page shows SvelteKit's error page, which the hold cannot stop.
- Vite 5 still reloads after a server restart, and Vite's experimental bundled dev mode is not covered. Vite 8.4 was checked; Vite 6 and 7 are expected to work but were not tested.

### Reading session state from components

The session notifies subscribers whenever a field is reassigned, with the keys that changed (see [How the core stays framework-free](#how-the-core-stays-framework-free)). How a component subscribes depends on the binding:

- **Svelte:** the `svedit` Session keeps one `$state` signal per session key. Reading `session.doc`, `session.selection`, `session.can_undo` or a command's `disabled` inside a `$derived`, `$effect` or template subscribes automatically. Get the editor context with `getContext('svedit')`.
- **Vue:** the `@svedit/vue` Session keeps one `shallowRef` per session key and marks the session raw. Reads inside `computed`, `watchEffect` or templates subscribe automatically. Get the editor context with `inject('svedit')`.
- **React:** nothing is tracked implicitly. Components pick what they need with a selector, and re-render only when that value changes:

```jsx
import { useSvedit, useNode, useVersion, useSveditContext } from '@svedit/react';

// Re-render when the selected value changes (compared with Object.is). The
// selector only runs again for changes to the session keys it read.
const editable = useSvedit((ctx) => ctx.editable);
const can_undo = useSvedit((ctx) => ctx.session.can_undo);

// Shortcut for the node (or property value) at a path. Values are
// copy-on-write, so an unchanged node keeps its reference.
const node = useNode(path);

// The raw context object (session, editable, canvas_el, focus_canvas, ...)
const svedit = useSveditContext();

// Re-render on every change (e.g. for a toolbar that reads many values)
useVersion(session);
```

`useSvedit`, `useNode` and `useSveditContext` must be called inside a component rendered under `<Svedit>`. Pass `shallow_equal` (exported from `@svedit/react`) as the second argument of `useSvedit` when the selector returns a fresh object. Outside the editor tree, subscribe with `useSnapshot([session], () => ...)` or `useVersion(session)`.

The editor context has the same shape in all three bindings (`SveditContext`): `session`, `editable`, `is_composing`, `canvas_el`, `canvas_focused` and `focus_canvas()`. The React context additionally exposes `subscribe` and `version` for its own state.

### Utilities

```js
session.doc.document_id; // The document's root ID
session.generate_id(); // Generate a new unique ID
session.config; // Access the config object
session.to_json(); // Serialize the reachable document for persistence
session.traverse(node_id); // Get all nodes reachable from a node
session.select_parent(); // Select parent of current selection
```

## Transforms

Transforms are pure functions that modify a transaction. They encapsulate common editing operations like breaking text nodes, joining nodes, or inserting new content.

Transforms take a transaction (`tr`) as their parameter and return `true` if successful or `false` if the transform cannot be applied (e.g., wrong selection type or invalid state).

```js
// Example: break a text node at the caret
import { break_text_node } from 'svedit';

const tr = session.tr;
const success = break_text_node(tr);
if (success) {
	session.apply(tr);
}
```

### Built-in transforms

Svedit provides several core transforms in [`packages/core/src/lib/transforms.ts`](packages/core/src/lib/transforms.ts):

- `break_text_node(tr)` - Split a text node at the caret position
- `join_text_node(tr)` - Join current text node with the previous one
- `insert_default_node(tr)` - Insert the node array's default node type at a collapsed node caret. Returns `false` when the array has no default node type (several `node_types` and no `default_node_type`) or no room
- `insert_node_of_type(tr, type, content?)` - Insert a node of `type` at the current node selection, replacing selected nodes, through the type's inserter or from schema defaults. Returns `false` without any change when the selection is not a node selection, the array does not allow the type or is full (`max_items`)
- `insert_default_node_before(tr)` - Insert the node array's default node before the node that owns the text selection (a paragraph, a list item, or a story whose title holds the caret), without splitting or changing that node
- `type_into_new_node(tr)` - At a collapsed node caret, insert the array's default node and put the text caret at the start of its first text property, ready for `tr.insert_text()`. Returns `false` when no such node fits there or it has no text property; discard the transaction then
- `exit_break(tr)` - Leave nested content: insert the default node of the outermost node array on the selection path right after the node holding the selection there (a paragraph after the list from inside a list item, after the story from its title or a button), and move the caret into it. Text is not split
- `can_insert_nodes(tr, count?)` - Whether the current node selection can take `count` (default 1) new nodes under the array's `max_items` / `min_items`. An inserter that creates nodes should call it first, so a refusal creates no orphan nodes
- `get_exit_break_caret(target, selection)` / `get_node_insert_caret_before(target, selection)` - The node carets `exit_break` and `insert_default_node_before` insert at, or `null`; `target` is a `Session` or a `Transaction`
- `set_properties(tr, path, properties)` - Set several properties of a node at once (a helper that returns nothing)

`exit_break` and `insert_default_node_before` return `false` without any change, and leave the selection where it was, when there is no target node array, the array has no default node type, or it is full.

### Composability

Transforms are composable. You can build higher-level transforms from lower-level ones:

```js
function custom_transform(tr) {
	// Compose multiple transforms
	if (!break_text_node(tr)) return false;
	if (!insert_default_node(tr)) return false;
	return true;
}
```

### Writing your own transforms

You're encouraged to write custom transforms for your application's specific needs. Keep them pure functions that operate on the transaction object:

```js
function insert_heading(tr) {
	const selection = tr.selection;

	if (selection?.type !== 'node' || !can_insert_nodes(tr)) return false;

	// Create and insert a heading node
	const heading_id = tr.generate_id();
	tr.create({
		id: heading_id,
		type: 'heading',
		content: { content: '', marks: [], annotations: [] }
	});
	// Refused when the node array is full (max_items)
	return tr.insert_nodes([heading_id]) !== false;
}
```

## Transaction

Transactions group multiple operations into atomic units that can be applied and undone as one. They provide the same read API as sessions (`tr.get()`, `tr.inspect()`, `tr.kind()`, `tr.generate_id()`), so transforms can query document state directly. See [`packages/core/src/lib/Transaction.ts`](packages/core/src/lib/Transaction.ts) for the full API.

### Basic usage

```js
const tr = session.tr; // Create a new transaction
tr.set(['node_1', 'title'], 'New Title'); // Modify properties
session.apply(tr); // Apply atomically
```

### Node operations

```js
// Create a new node (must include all required properties from schema)
tr.create({
	id: 'paragraph_1',
	type: 'paragraph',
	content: { content: '', marks: [], annotations: [] }
});

// Delete a node (cascades to unreferenced child nodes)
tr.delete('paragraph_26');

// Insert nodes at current node selection (returns false and changes nothing
// when the node array would exceed max_items)
tr.insert_nodes(['paragraph_1', 'list_1']);

// Build a subgraph from existing nodes (generates new IDs)
const new_node_id = tr.build('the_list', {
	first_item: {
		id: 'first_item',
		type: 'list_item',
		content: node.content
	},
	the_list: {
		id: 'the_list',
		type: 'list',
		list_items: { nodes: ['first_item'], marks: [], annotations: [] }
	}
});
```

### Text operations

```js
// Insert text at caret (replaces selection if expanded)
tr.insert_text('Hello');

// Toggle mark on selected text (marks are mutually exclusive)
tr.toggle_mark('strong');
tr.toggle_mark('link', { href: 'https://example.com' });

// Toggle annotation on selected text (competes only with same-type annotations)
tr.toggle_annotation('comment');

// Delete selected text or nodes
tr.delete_selection();

// Replace a grapheme range of a text property, without a selection
// (insert with delete_count 0, delete with an empty string)
tr.splice(['story_1', 'title'], 0, 5, 'Last'); // 'First story' -> 'Last story'
```

`tr.splice(path, start, delete_count, text)` edits a text property the way typing does: offsets count grapheme clusters (as selections and mark ranges do), marks and annotations containing the edit grow or shrink, and attachment nodes whose range disappears are deleted when nothing else references them. It leaves `tr.selection` alone, like `tr.set`, so move the selection yourself when the edit shifts it. `insert_text` and text deletions use it, which is why typing records small `splice` ops in the history rather than a copy of the whole paragraph per keystroke (see [Splice ops](#splice-ops)).

### Selection

```js
// Set the selection after operations
tr.set_selection({
	type: 'text',
	path: ['node_1', 'content'],
	anchor_offset: 0,
	focus_offset: 5
});
```

All transaction methods return `this` for chaining:

```js
tr.create(node).insert_nodes([node.id]).set_selection(new_selection);
```

## Commands

Commands provide a structured way to implement user actions. Commands are stateful and UI-aware, unlike transforms which are pure functions.

There are two types of commands in Svedit:

- **Document-scoped commands** - Bound to a specific Svedit instance/document and only active when that editor has focus
- **App-level commands** - Operate at the application level, independent of any specific document

Let's start with document-scoped commands, which are the foundation of the editing experience.

### Document-scoped commands

Document-scoped commands operate on a specific document and have access to its selection, content, and editing state through a context object.

#### Creating a document-scoped command

Extend the `Command` base class and implement the `is_enabled()` and `execute()` methods:

```js
import { Command } from 'svedit';

class ToggleStrongCommand extends Command {
	is_enabled() {
		return this.context.editable && this.context.session.selection?.type === 'text';
	}

	execute() {
		this.context.session.apply(this.context.session.tr.toggle_mark('strong'));
	}
}
```

#### Document command context

Document-scoped commands receive a `context` object with access to the Svedit instance's state (the `EditorContext` type):

- `context.session` - The current session instance
- `context.editable` - Whether the editor is in edit mode
- `context.canvas_el` - The DOM element of the Svedit editor canvas
- `context.canvas_focused` - Whether the canvas currently has focus
- `context.is_composing` - Whether IME composition is currently taking place
- `context.focus_canvas()` - Moves focus back into the canvas

### Command lifecycle methods

**`is_enabled(): boolean`**

Determines if the command can currently be executed. This is automatically evaluated and exposed as the `disabled` getter, which can be used to disable UI elements.

```js
is_enabled() {
  return this.context.editable && this.context.session.selection?.type === 'text';
}
```

**`execute(): void | Promise<void>`**

Executes the command's action. Can be synchronous or asynchronous.

```js
execute() {
  const tr = this.context.session.tr;
  tr.insert_text('Hello');
  this.context.session.apply(tr);
}
```

#### Built-in document commands

Svedit provides several [core commands](packages/core/src/lib/Command.ts) out of the box:

- `UndoCommand` - Undo the last change
- `RedoCommand` - Redo the last undone change
- `SelectParentCommand` - Select the parent of the current selection, up to the top level, where it clears the selection (repeated Escape). Enabled whenever there is a selection, so Escape reaches an app's own keymap scope only once nothing is selected
- `SelectAdjacentFieldCommand('next' | 'previous')` - Move to the next or previous field in document order (Tab and Shift+Tab): a text property (caret at its start, or at its end going back), a custom property or an empty node array. Reads the rendered canvas through the context's `canvas_el`; disabled past the first or last field, so the focus moves on as usual
- `LevelStepCommand('after' | 'before')` - Step a node caret one level out of or into a nested node array, where the two levels meet (the arrow keys). At the last gap of an array that its node ends with, `after` moves to the gap after that node; at a gap before a node that starts with an array, it moves to that array's first gap; `before` is the reverse. Disabled everywhere else, so the arrow key keeps its native movement. Bind it to the arrow keys, as the demos do: where the gaps of two levels would share a line only one level shows its gap, and the native caret skips the other
- `ToggleMarkCommand` - Toggle marks on text or node-array selections
- `ToggleAnnotationCommand` - Toggle annotations on text or node-array selections
- `AddNewLineCommand` - Insert newline character in text
- `BreakTextNodeCommand` - Split text node at caret
- `SelectAllCommand` - Progressively expand selection
- `InsertDefaultNodeCommand` - Insert a new node at caret
- `InsertDefaultNodeBeforeCommand` - Insert a new node before the node holding the text caret
- `ExitBreakCommand` - Leave nested content with a new node after the outer block

Typing at a node caret starts a node of the array's default type with the typed text in its first text property (`type_into_new_node(tr)` in the transforms). The new node and what is typed into it right away form one history entry, so one undo removes both. Plain keystrokes only: a composition (a dead key or an input method) at a node caret inserts nothing.

`InsertDefaultNodeBeforeCommand` and `ExitBreakCommand` are disabled wherever their transform would do nothing, so the key falls through to other keymap scopes (for example an app-level Cmd+Enter).

#### Using document commands

Commands are created by passing them a context object from the Svedit component. See a complete example in the demos' `demo_config.ts` in the `create_commands_and_keymap` configuration function:

```js
create_commands_and_keymap: (context) => {
	const commands = {
		undo: new UndoCommand(context),
		redo: new RedoCommand(context),
		toggle_strong: new ToggleMarkCommand('strong', context),
		toggle_emphasis: new ToggleMarkCommand('emphasis', context)
		// ... more commands
	};

	const keymap = define_keymap({
		'meta+z,ctrl+z': [commands.undo],
		'meta+b,ctrl+b': [commands.toggle_strong]
		// ... more keybindings
	});

	return { commands, keymap };
};
```

The result is stored on the session as `session.commands` and `session.keymap`. Bind commands to UI elements in your components:

<details open>
<summary>Svelte</summary>

```svelte
<button
	disabled={session.commands.toggle_strong.disabled}
	class:active={session.commands.toggle_strong.active}
	onclick={() => session.commands.toggle_strong.execute()}
>
	Bold
</button>
```

</details>

<details>
<summary>React</summary>

The component must subscribe to the session (e.g. with `useVersion(session)`) so it re-renders when `disabled`/`active` change:

```jsx
<button
	disabled={session.commands.toggle_strong.disabled}
	className={session.commands.toggle_strong.active ? 'active' : undefined}
	onClick={() => session.commands.toggle_strong.execute()}
>
	Bold
</button>
```

</details>

<details>
<summary>Vue</summary>

```vue
<button
	:disabled="session.commands.toggle_strong.disabled"
	:class="{ active: session.commands.toggle_strong.active }"
	@click="session.commands.toggle_strong.execute()"
>
	Bold
</button>
```

</details>

#### Derived state in commands

Commands can have derived state for UI binding; the `active` property of the toggle commands is a common pattern. The `disabled` property is automatically derived from `is_enabled()` on all commands and recomputed on access. A plain getter is enough in all three bindings, because the session reads inside it are tracked (Svelte, Vue) or the component is subscribed to the session anyway (React):

```js
class ToggleEmphasisCommand extends Command {
	get active() {
		return this.context.session.active_mark?.node.type === 'emphasis';
	}

	is_enabled() {
		return this.context.editable && this.context.session.selection?.type === 'text';
	}

	execute() {
		this.context.session.apply(this.context.session.tr.toggle_mark('emphasis'));
	}
}
```

To memoize an expensive derivation, use the framework's primitive behind the getter: a `$derived` field in Svelte (`active = $derived(...)` in a `.svelte.js` module), a `computed` in Vue (`#active = computed(() => ...)` and `get active() { return this.#active.value }`), or the core's `derived(session, fn)` in React (`#active = derived(this.context.session, () => ...)` and `get active() { return this.#active() }`), which recomputes only when session state it read has changed, and works the same in all three frameworks.

#### DOM access in commands

Commands can access the DOM through the context or global APIs. Nothing in the DOM carries a path: a path holds indexes, and an index changes for every node after an insert. `context.path_of(element)` computes the path of the node, node array or property an element is or lies inside, and `context.element_at(path)` finds the element rendering a path (null while nothing renders it):

```js
import { Command } from 'svedit';

class FocusNextSelectableCommand extends Command {
	execute() {
		const selectables = this.context.canvas_el.querySelectorAll('.svedit-selectable');
		const next = selectables[0]; // Find next based on current selection
		const path = this.context.path_of(next);
		this.context.session.selection = { type: 'text', path, anchor_offset: 0, focus_offset: 0 };
	}
}
```

A mark or annotation (a link, a highlight) renders inside its text and has no entry of its own: for an element inside one, `path_of` gives the text property's path. Both lookups answer for the latest render, so call them after the framework has flushed a change.

### App-level commands and scope hierarchy

While document-scoped commands operate on a specific Svedit instance, app-level commands operate at the application level and handle concerns like saving, loading, switching between edit/view modes, or managing multiple documents.

#### Understanding the scope stack

Svedit uses a scope hierarchy (scope stack) to manage which commands are active at any given time:

1. **App-level scope** (top level) - Commands that are always available, independent of document focus
2. **Document-level scope** (per Svedit instance) - Commands bound to a specific document/editor

When a Svedit instance gains focus:

- The previous document's scope is **popped** from the stack (its commands become inactive)
- The newly focused document's scope is **pushed** onto the stack (its commands become active)

This means commands automatically work with the correct document based on focus.

#### Creating app-level commands

App-level commands have their own context, separate from any specific document:

```js
import { Command } from 'svedit';

class SaveCommand extends Command {
	is_enabled() {
		return this.context.editable;
	}

	async execute() {
		await this.context.save_all_documents();
		this.context.show_notification('All changes saved');
	}
}

class ToggleEditModeCommand extends Command {
	is_enabled() {
		return !this.context.editable;
	}

	execute() {
		this.context.editable = true;
	}
}
```

#### App-level context

The app-level context contains application-wide state and methods. It is a plain object whose getters and setters read and write your app's reactive state, so the same command classes work in every framework:

<details open>
<summary>Svelte</summary>

```js
let editable = $state(true);

const app_context = {
	get editable() {
		return editable; // App-level editable state
	},
	set editable(value) {
		editable = value;
	},
	get session() {
		return session;
	},
	get app_el() {
		return app_el;
	}
};

const app_commands = {
	save: new SaveCommand(app_context),
	toggle_edit: new ToggleEditModeCommand(app_context)
};
```

</details>

<details>
<summary>React</summary>

Reactive state lives in React state; the context reads the latest value from a ref so that commands created once (in a `useMemo`) never see a stale closure:

```jsx
const [editable, set_editable] = useState(true);
const editable_ref = useRef(editable);
editable_ref.current = editable;

const app_context = {
	get editable() {
		return editable_ref.current; // App-level editable state
	},
	set editable(value) {
		set_editable(value);
	},
	get session() {
		return session;
	},
	get app_el() {
		return app_el.current;
	}
};
```

</details>

<details>
<summary>Vue</summary>

```js
const editable = ref(true);

const app_context = {
	get editable() {
		return editable.value; // App-level editable state
	},
	set editable(value) {
		editable.value = value;
	},
	get session() {
		return session;
	},
	get app_el() {
		return app_el.value;
	}
};
```

</details>

## Scope-aware keyboard shortcuts

The KeyMapper manages keyboard shortcuts using a scope-based stack system. Scopes are tried from top to bottom (most recent to least recent), allowing more specific keymaps to override general ones.

### Basic usage

```js
import { KeyMapper, define_keymap } from 'svedit';

const key_mapper = new KeyMapper();

// Define a keymap
const keymap = define_keymap({
	'meta+z,ctrl+z': [document_commands.undo],
	'meta+b,ctrl+b': [document_commands.bold],
	enter: [document_commands.break_text_node]
});

// Push the keymap onto the scope stack
key_mapper.push_scope(keymap);

// Handle keydown events
window.addEventListener('keydown', (event) => {
	key_mapper.handle_keydown(event);
});
```

The demos bind Cmd/Ctrl+Enter to `exit_break` and Cmd/Ctrl+Shift+Enter to `insert_default_node_before` (see [Built-in transforms](#built-in-transforms)):

```js
'meta+enter,ctrl+enter': [commands.exit_break],
'meta+shift+enter,ctrl+shift+enter': [commands.insert_default_node_before],
```

Like every shortcut with a modifier, they do not fire while a virtual keyboard is open. Tab is the one key whose modifiers still count then: a virtual keyboard has no Tab key, so Shift+Tab comes from a hardware keyboard (a tablet's) and means it.

### Providing the key mapper to `<Svedit>`

`<Svedit>` pushes the session keymap (from `create_commands_and_keymap`) when the canvas gains focus and pops it when focus leaves. For that it needs the app's key mapper, which you provide from a parent component:

| Framework | Provide                                                   | How `<Svedit>` reads it        |
| --------- | --------------------------------------------------------- | ------------------------------ |
| Svelte    | `setContext('key_mapper', key_mapper)`                    | `getContext('key_mapper')`     |
| React     | `<KeyMapperContext.Provider value={key_mapper}>...</...>` | `useContext(KeyMapperContext)` |
| Vue       | `provide('key_mapper', key_mapper)`                       | `inject('key_mapper')`         |

The key mapper is optional in all three: without one, the document keymap is simply never pushed.

### Key syntax

- **Multiple modifiers**: `meta+shift+z`, `ctrl+alt+k`
- **Cross-platform**: `meta+z,ctrl+z` (tries Meta+Z first, then Ctrl+Z)
- **Modifiers**: `meta`, `ctrl`, `alt`, `shift`
- **Keys**: Any key name (e.g., `a`, `enter`, `escape`, `arrowup`)

### Command arrays

Commands are wrapped in arrays to support fallback behavior:

```js
define_keymap({
	'meta+b,ctrl+b': [
		document_commands.bold, // Try this first
		document_commands.fallback // Use this if first is disabled
	]
});
```

### Scope stack

Use `push_scope()` and `remove_scope()` to manage different keyboard contexts:

```js
// App-level keymap (always active)
const app_keymap = define_keymap({
	'meta+s,ctrl+s': [app_commands.save],
	'meta+n,ctrl+n': [app_commands.new_document]
});
key_mapper.push_scope(app_keymap);

// Document-level keymap (active when editor has focus)
const doc_keymap = define_keymap({
	'meta+z,ctrl+z': [document_commands.undo],
	'meta+b,ctrl+b': [document_commands.bold]
});

// When editor gains focus:
key_mapper.push_scope(doc_keymap);

// When editor loses focus:
key_mapper.remove_scope(doc_keymap);
```

The KeyMapper tries scopes from top to bottom, so push more specific keymaps last. `remove_scope(keymap)` removes that keymap wherever it is in the stack, so it stays correct when another scope (for example a modal's) was pushed on top in the meantime. `pop_scope()` removes whatever is on top and is only safe when you know your scope is the topmost one. `<Svedit>` pushes the session keymap on focus and removes exactly that keymap on blur.

## Selection

Selections are at the heart of Svedit. There are just three types of selections:

### Terminology note

- Use "node" as the domain term.
- Use "node caret" for a collapsed node selection.
- Use "node gap" for the DOM landing zone between nodes.

1. **Text Selection**: A text selection spans across a range of characters in a string. E.g. the below example has a collapsed caret at position 1 in a text property 'content'.

```js
{
  type: 'text',
  path: ['page_1234', 'body', 0, 'content'],
  anchor_offset: 1,
  focus_offset: 1
}
```

2. **Node Selection**: A node selection spans across a range of nodes inside a node_array. The below example selects the nodes at index 3 and 4.

```js
{
  type: 'node',
  path: ['page_1234', 'body'],
  anchor_offset: 2,
  focus_offset: 4
}
```

3. **Property Selection**: A property selection addresses one particular property of a node.

```js
{
  type: "property",
  path: [
    "page_1",
    "body",
    11,
    "image"
  ]
}
```

You can access the current selection through `session.selection` anytime. And you can programmatically set the selection using `session.selection = new_selection`.

### Keeping the caret in view

When the selection changes from the model (typing, Enter, undo, commands, an inserter, app code), Svedit scrolls just enough to bring the caret into view. Selection changes the browser makes itself (arrow keys, clicks, dragging) are left to the browser's own caret scrolling, and [ingested changes](#ingested-changes-and-the-viewport) never scroll.

- For a text selection it reveals the caret itself, not the whole text property, so a visible caret never moves and a caret below the fold in a long paragraph is found.
- Node carets at a middle gap are revealed when their neighbouring nodes are hidden by any scroller around them, not only by the window.
- When a node caret lands on the first or last gap of a node array, Svedit first scrolls the array itself to that end, then scrolls the page (and any scrolling ancestor) so the edge node and the caret gap beside it are in view. The reveal keeps `--node-caret-edge-gap` (24px by default) of room around the edge node, so the gap outside the array is visible too. An empty array is revealed as a whole.

The area that counts as visible is the intersection of every scroll container around the caret, the window and the visual viewport (which the iOS keyboard shrinks), each minus its `scroll-padding`. Declare floating chrome there, and reveals keep the caret clear of it:

```css
/* A 64px toolbar fixed to the bottom of the page */
html {
	scroll-padding-bottom: 64px;
}

/* Or, when the editor scrolls inside a pane */
.editor-pane {
	overflow: auto;
	scroll-padding-bottom: 64px;
}
```

## Rendering

Now you can start making your pages in-place editable by wrapping your design inside the `<Svedit>` component. The props are the same everywhere (`session`, `path`, `editable`, optional `class`/`className`, `autocapitalize`, `spellcheck`); what differs is how the `editable` flag flows back out when a command (like save) flips it, and how you get hold of `focus_canvas()`:

<details open>
<summary>Svelte</summary>

```svelte
<Svedit {session} path={[session.doc.document_id]} bind:editable bind:this={svedit_ref} />
```

`editable` is bindable; pass `editable={true}` for a fixed value. `svedit_ref.focus_canvas()` focuses the canvas.

</details>

<details>
<summary>React</summary>

```jsx
<Svedit
	ref={svedit_ref}
	session={session}
	path={[session.doc.document_id]}
	editable={editable}
	on_editable_change={set_editable}
/>
```

`editable` is controlled when you pass it together with `on_editable_change`; omit both to let the editor manage the flag itself (defaults to `false`). The component exposes `focus_canvas()` through its `ref` (type `SveditHandle`).

</details>

<details>
<summary>Vue</summary>

```vue
<Svedit
	ref="svedit_ref"
	:session="session"
	:path="[session.doc.document_id]"
	v-model:editable="editable"
/>
```

`editable` is a two-way bindable model prop; pass `:editable="true"` for a plain read of the prop. The component exposes `focus_canvas()` through a template ref. The root `path` is compared by value, so an inline array such as `:path="[session.doc.document_id]"` does not re-render the document on every edit.

</details>

### Several editors on one page

Anchor names are global to the page, and Svedit derives them from node ids (see [Anchor names](#anchor-names)). Two editors that show the same document (the same `document_id`), for example a split view or a preview next to the editor, therefore produce the same names, and the gaps, markers and overlays of one editor can attach to the nodes of the other. Give each editor's wrapper its own anchor scope:

```css
.editor-pane {
	anchor-scope: all;
}
```

Anchors inside the pane are then only visible to elements inside it. Put overlays that anchor to the selection inside the same pane (the `overlays` system component already is), and leave the scope off when an element outside the pane must anchor to names inside it.

## Node components

Node components render specific node types in your document. Each node component receives a `path` prop and uses the `<Node>` wrapper component along with property components to render the node's content.

### Basic structure

A typical node component follows this pattern:

<details open>
<summary>Svelte</summary>

```svelte
<script>
	import { Node, TextProperty } from 'svedit';
	let { path } = $props();
</script>

<Node {path}>
	<div class="my-node">
		<TextProperty path={[...path, 'content']} />
	</div>
</Node>
```

</details>

<details>
<summary>React</summary>

```jsx
import { Node, TextProperty } from '@svedit/react';

export default function MyNode({ path }) {
	return (
		<Node path={path}>
			<div className="my-node">
				<TextProperty path={[...path, 'content']} />
			</div>
		</Node>
	);
}
```

</details>

<details>
<summary>Vue</summary>

```vue
<script setup>
import { Node, TextProperty } from '@svedit/vue';
defineProps(['path']);
</script>

<template>
	<Node :path="path">
		<div class="my-node">
			<TextProperty :path="[...path, 'content']" />
		</div>
	</Node>
</template>
```

</details>

### The `<Node>` wrapper

Every node component must wrap its content in the `<Node>` component. This wrapper:

- Registers the node with the editor
- Handles selection and caret behavior
- Provides the foundation for editing interactions

### Node selection state

Every node element (the `<Node>` wrapper in Svelte, React and Vue) carries attributes that say how it relates to the current selection, so node components can react to it from CSS alone:

- `data-selected`: every node inside a node selection.
- `data-holds-selection`: every node the selection lies inside, at any depth: a text caret or range in one of its properties, a property selection (an image, say), or a node selection in a node array below it. A node selected as a whole in its parent's array is `data-selected`, not `data-holds-selection`.
- `data-caret-after`: the node right before a node caret (a collapsed node selection), so the caret is after it.
- `data-caret-before`: the node right after a node caret.

The attributes are updated only on the nodes whose state changes, so a caret move touches at most a handful of elements however long the document is.

The same rules are available as pure functions, for code that needs them outside the DOM:

```js
import { selection_holds, caret_side } from 'svedit'; // or '@svedit/react', '@svedit/vue'

selection_holds(session.selection, ['page_1', 'body', 2]); // true while the selection is inside body[2]
caret_side(session.selection, ['page_1', 'body', 2]); // 'before', 'after' or null
```

#### Revealing hidden children while editing

Tabs, accordions and decks often hide all children but one. While editing, the child that holds the selection, or sits right after a node caret, should be visible so the caret never lands in hidden content. Scope the rule to your own component:

```css
.svedit.editable
	.accordion-item:is([data-holds-selection], [data-selected], [data-caret-before])
	> .answer {
	display: block;
}
```

Open the child after the caret (`data-caret-before`), not the one before it, so the node gap the caret sits in stays where it is. If the component toggles itself with a native `<details>` element, also keep a click on its `<summary>` from closing it while editing (`preventDefault()` in edit mode), or a click can hide the content that holds the caret.

#### Keep `:has()` component-scoped

Prefer these attributes over `:has()`. When you do need `:has()`, scope it to your component's own class. A generic rule such as `[data-type='node']:has(.focused)` is re-checked on every node for every caret move; on a 2,000-block document in Chromium that was measured at 125 to 435 ms per caret move, against 1 to 3 ms for a component-scoped rule or for the attributes above.

### Selecting a node with a click

Object-like nodes (cards, notes, pins, media) are easier to handle when a click on them selects the whole node instead of placing a caret. Mark the clickable surface with `data-select="node"`:

```svelte
<Node {path}>
	<div class="card" data-select="node">
		<CustomProperty path={[...path, 'image']}>…</CustomProperty>
		<TextProperty path={[...path, 'title']} />
	</div>
</Node>
```

A primary-button press on the marked region selects its node (the nearest `data-type="node"` element at or above the region) as a node selection in its parent node array. The selection is set before the canvas takes focus, so on iOS the virtual keyboard stays closed. A mouse selects on the press. A finger or a pen may be starting a scroll, so it selects once the press is a tap.

The press keeps its native behaviour, and selects nothing, when:

- it is not the primary button, or a modifier key is held (shift-click, ctrl-click for the context menu, alt and cmd);
- it lands on text, a custom property, a node gap or a nested node inside the region, so a click into a card's title still places the caret there;
- it lands on a form field (`input`, `textarea`, `select`);
- the editor is in read mode.

The attribute works the same way in Svelte, React and Vue: `<Node>` and plain elements forward it like any other attribute. The bindings use the core helper `node_region_selection(session, event, canvas_el)`, which returns the node selection a press asks for, or `null`.

### Property components

Svedit provides specialized components for rendering different property types. The examples use Svelte syntax; in React use `className` and `path={...}`, in Vue use `class` and `:path="..."`.

**`<TextProperty>`** - For editable text content with inline marks:

```svelte
<TextProperty tag="p" class="body" path={[...path, 'content']} placeholder="Enter text here" />
```

**`<NodeArrayProperty>`** - For container properties that hold multiple nodes:

```svelte
<NodeArrayProperty class="list-items" path={[...path, 'list_items']} />
```

Node arrays can also carry marks and annotations when their schema includes `mark_types`/`annotation_types`. The value still has one `nodes` array, plus `marks` and `annotations` arrays whose offsets refer to node indexes:

```js
buttons: {
	nodes: ['button_1', 'button_2', 'button_3'],
	marks: [{ start_offset: 0, end_offset: 2, node_id: 'section_1' }],
	annotations: []
}
```

`<NodeArrayProperty>` wraps marked ranges with the matching mark component, just like `<TextProperty>` does for text ranges. Child node components also receive range context through two optional props, `mark` and `annotations`:

<details open>
<summary>Svelte</summary>

```svelte
<script>
	let { path, mark: section = null, annotations = [] } = $props();
</script>

<div class:section-start={section?.is_start}>
	<!-- render node content -->
</div>
```

</details>

<details>
<summary>React</summary>

```jsx
export default function MyNode({ path, mark = null, annotations = [] }) {
	return (
		<div className={mark?.is_start ? 'section-start' : undefined}>{/* render node content */}</div>
	);
}
```

</details>

<details>
<summary>Vue</summary>

```vue
<script setup>
const props = defineProps({
	path: Array,
	mark: { type: Object, default: null },
	annotations: { type: Array, default: () => [] }
});
</script>

<template>
	<div :class="{ 'section-start': mark?.is_start }">
		<!-- render node content -->
	</div>
</template>
```

</details>

`mark` is the mark wrapping the child node, or `null` when none does — mark exclusivity guarantees there is at most one. `annotations` contains all annotations covering the child node, including overlapping ones. Annotations are data-only: they never wrap and are never rendered as components. Each entry contains the flattened attachment plus context for the current child node: `start_offset`, `end_offset`, `node_id`, `index`, `node`, `is_start`, `is_middle`, `is_end`. `node` is the resolved mark or annotation node, `index` is the position in the parent `marks`/`annotations` array, and the `is_*` flags describe the current child node's position in the attached range.

For styling, you usually don't need the props at all: `<Node>` adds range classes to the node wrapper automatically. A node covered by a `section` mark gets `mark-section`, a node covered by a `marker` annotation gets `anno-marker` — plus `-start`/`-end` variants on the run's first/last covered node. So styling a mark or annotation type — including types without a component — is pure CSS:

```css
.anno-marker {
	background: color-mix(in oklch, var(--accent) 13%, transparent);
}
```

Use the `annotations` prop only when a component should render something richer than styles (badges, margin indicators, etc.).

> **One path = one DOM mount, one reference = one name.** A document may
> reference one node several times: the same nav from `header` and `footer`,
> the same media block twice in one array. Every reference is a mount of its
> own with a name of its own (see [Anchor names](#anchor-names)): each copy
> draws its own gaps and markers and carries its own element `id`. To show a
> node in two places, reference it twice in the document. Editing either copy
> edits the one node.
>
> What stays unsupported is rendering one _path_ twice: two components for the
> same `nav_items` array, one in the header and one in the footer, share one
> name and one selection. Svedit warns when it sees that.
>
> Inside a node component, use `node_key_of(session, path)`, not `node.id`,
> wherever a mount needs a name of its own, such as an input `id` or a radio
> group `name`. A node mounted twice is then two inputs.

**`<CustomProperty>`** - For custom properties like images or other non-text content:

```svelte
<CustomProperty class="image-wrapper" path={[...path, 'image']}>
	<div contenteditable="false">
		<img src={node.image} alt={node.title.content} />
	</div>
</CustomProperty>
```

(In React, write `contentEditable={false}`; in Vue, `:src`/`:alt` bindings.)

### Accessing node data

Node components read their node through the editor context's session. Each binding has its own idiom for making that read reactive:

<details open>
<summary>Svelte</summary>

```svelte
<script>
	import { getContext } from 'svelte';
	const svedit = getContext('svedit');

	let { path } = $props();
	let node = $derived(svedit.session.get(path));
	let layout = $derived(node.layout || 1);
</script>
```

</details>

<details>
<summary>React</summary>

Use the `useNode` hook; it re-renders the component when the node changes. The editor context (session, editable, canvas state) is available through `useSveditContext()` and `useSvedit(selector)`:

```jsx
import { useNode, useSvedit } from '@svedit/react';

export default function MyNode({ path }) {
	const node = useNode(path);
	const editable = useSvedit((ctx) => ctx.editable);
	const layout = node.layout || 1;
	// ...
}
```

</details>

<details>
<summary>Vue</summary>

```vue
<script setup>
import { computed, inject } from 'vue';
const svedit = inject('svedit');

const props = defineProps(['path']);
const node = computed(() => svedit.session.get(props.path));
const layout = computed(() => node.value.layout || 1);
</script>
```

</details>

The demos wrap this in a small typed helper (`get_svedit_context()` in Svelte and Vue, `useAppSvedit()` in React, see `svedit_context.ts`) so that `session.get(path)` results carry the app's node types.

### Example: Text component

Here's a complete example of a text node component that supports multiple layouts:

<details open>
<summary>Svelte</summary>

```svelte
<script>
	import { getContext } from 'svelte';
	import { Node, TextProperty } from 'svedit';

	const svedit = getContext('svedit');
	let { path } = $props();
	let node = $derived(svedit.session.get(path));
	let layout = $derived(node.layout || 1);
	let tag = $derived(layout === 1 ? 'p' : `h${layout - 1}`);
</script>

<Node {path}>
	<div class="text layout-{layout}">
		<TextProperty {tag} class="body" path={[...path, 'content']} placeholder="Enter text" />
	</div>
</Node>
```

</details>

<details>
<summary>React</summary>

```jsx
import { Node, TextProperty, useNode } from '@svedit/react';

export default function Text({ path }) {
	const node = useNode(path);
	const layout = node.layout || 1;
	const tag = layout === 1 ? 'p' : `h${layout - 1}`;

	return (
		<Node path={path}>
			<div className={`text layout-${layout}`}>
				<TextProperty
					tag={tag}
					className="body"
					path={[...path, 'content']}
					placeholder="Enter text"
				/>
			</div>
		</Node>
	);
}
```

</details>

<details>
<summary>Vue</summary>

```vue
<script setup>
import { computed, inject } from 'vue';
import { Node, TextProperty } from '@svedit/vue';

const svedit = inject('svedit');
const props = defineProps(['path']);
const node = computed(() => svedit.session.get(props.path));
const layout = computed(() => node.value.layout || 1);
const tag = computed(() => (layout.value === 1 ? 'p' : `h${layout.value - 1}`));
</script>

<template>
	<Node :path="path">
		<div :class="`text layout-${layout}`">
			<TextProperty :tag="tag" class="body" :path="[...path, 'content']" placeholder="Enter text" />
		</div>
	</Node>
</template>
```

</details>

### Example: List component

A simple list component that renders child items (Svelte shown; the React and Vue versions follow the basic structure above):

```svelte
<script>
	import { Node, NodeArrayProperty } from 'svedit';
	let { path } = $props();
</script>

<Node {path}>
	<div class="list">
		<NodeArrayProperty path={[...path, 'list_items']} />
	</div>
</Node>
```

### Registering node components

Node components are registered in the document config's `node_components` map:

```js
const session_config = {
	node_components: {
		text: Text,
		story: Story,
		list: List,
		list_item: ListItem
		// ... other components
	}
};
```

The keys must be the snake_case node types in your schema. Svedit looks up node components directly by node type, so a node with `type: "list_item"` will look for a component registered as `list_item`.

### Mark components

Mark components render marked ranges in place and are registered in `node_components` like any other node type. For text marks they receive `path` and `content` (the marked text); for node-array marks they receive `path` and the wrapped nodes. The selection mapping walks the DOM inside the contenteditable canvas, so a node-array mark component must render the wrapped nodes directly inside one wrapper element, with no extra elements or anchor nodes between the node array and its nodes.

<details open>
<summary>Svelte</summary>

The wrapped nodes arrive as the `children` snippet (see [`Section.svelte`](packages/svelte/src/routes/components/Section.svelte)):

```svelte
<script>
	let { path, content, children } = $props();
</script>

<section class="section">
	{#if children}{@render children()}{:else}{content}{/if}
</section>
```

</details>

<details>
<summary>React</summary>

The wrapped nodes arrive as `children` (props type `MarkComponentProps`, see [`Section.tsx`](packages/react/src/routes/components/Section.tsx)):

```jsx
export default function Section({ path, content, children }) {
	return <section className="section">{children ?? content}</section>;
}
```

</details>

<details>
<summary>Vue</summary>

The wrapped nodes arrive in the default slot. Use a render function rather than a template `<slot />`, so the nodes are inserted without Vue fragment anchor nodes (see [`Section.vue`](packages/vue/src/routes/components/Section.vue)):

```js
import { defineComponent, h } from 'vue';

export default defineComponent({
	props: { path: Array, content: String },
	setup(props, { slots }) {
		return () =>
			h('section', { class: 'section' }, slots.default ? slots.default() : props.content);
	}
});
```

</details>

### Element attachments

Svedit's own components hook into the lifecycle of DOM elements (for viewport tracking and anchor positioning) with a small "attachment" abstraction: a function that receives the element and returns an optional cleanup. You rarely need it in app code, but it is exported for custom system components:

| Framework | Mechanism                                                                                          |
| --------- | -------------------------------------------------------------------------------------------------- |
| Svelte    | Svelte's native `{@attach fn}`                                                                     |
| React     | `const ref = useAttach(key, fn)` returns a ref callback; cleanup runs on unmount or key change     |
| Vue       | `v-attach` directive (`vAttach`) with `{ key, attach: fn }`; cleanup runs on unmount or key change |

## Mastering contenteditable

Svedit relies on the contenteditable attribute to make elements editable. The below example shows you
a simplified version of the markup of `<NodeGap>` and why it is implemented the way it is.

```html
<div contenteditable="true">
	<div class="some-wrapper">
		<!--
      Putting a <br> tag into a div gives you a single addressable caret position.

      Adding a &ZeroWidthSpace; (or any character) here will lead to 2 caret
      positions (one before, and one after the character)

      Using <wbr> will make it only addressable for ArrowLeft and ArrowRight, but not ArrowUp and ArrowDown.
      And using <span></span> will not make it addressable at all.

      Svedit uses this behavior for node gaps, and when an
      <TextProperty> is empty.
    -->
		<div class="node-gap"><br /></div>
		<!--
      If you create a contenteditable="false" island, there needs to be some content in it,
      otherwise it will create two additional caret positions. One before, and another one
      after the island.

      The Svedit demo uses this technique in `<NodeGap>` to create a node-caret
      visualization, that doesn't mess with the contenteditable caret positions.
    -->
		<div contenteditable="false" class="node-caret">&ZeroWidthSpace;</div>
	</div>
</div>
```

Further things to consider:

- If you make a sub-tree `contenteditable="false"`, be aware that you can't create a `contenteditable="true"` segment somewhere inside it. Svedit can only work reliably when there's one contenteditable="true" at root (it's set by `<Svedit>`)
- `<TextProperty>` and `<CustomProperty>` must not be wrapped in `contenteditable="false"` to work properly.
- Never leave a `contenteditable="false"` element completely empty. Chrome treats an empty non-editable element as a caret stop, so the arrow keys can move the caret onto it, where no selection maps. An empty child element is enough: the default `NodeGapMarkers` put an empty `<span class="gap-marker-anchor">` into every marker for this reason.
- Never apply `position: relative` to the direct parent of `<TextProperty>`, it will cause a [weird Safari bug](https://bsky.app/profile/michaelaufreiter.com/post/3lxvdqyxc622s) to destroy the DOM.
- Never apply `position: relative`, `position: absolute`, `position: fixed` to `<Node>` (data-type="node") in edit mode. Only `position: static` is permitted to allow css anchor positioning queries to resolve correctly.
- Don't position a node array itself (`position: relative`, `absolute`, `sticky`) in edit mode. Its gaps and markers are positioned against an ancestor and anchored to the array and its nodes, and a positioned array becomes their containing block. Gaps between nodes still sit in the right place, but the gaps and markers before the first and after the last node can then no longer reach outside the array: they stop at its edges and, where those nodes reach the edges, lie over them. If you need a positioned box around an array, position a wrapper element instead (see [Migration: positioned node arrays](#migration-positioned-node-arrays) for the empty-array placeholder).
- Never use an `<a>` tag inside a `contenteditable="true"` element, as it will cause unexpected behavior. Make it a `<div>` while editing, and an `<a>` in read-only mode (when `svedit.editable` is `false` ).
- Avoid adding css `margin` to nodes inside node arrays when using flex or grid layouts. Use `gap` on the container instead. This ensures `NodeGap` and `NodeGapMarkers` render consistently. If you need to add a margin, add it to a child element of Node.
- Form fields (`<input>`, `<textarea>`, `<select>`) inside the canvas edit themselves: Svedit leaves their beforeinput, composition, copy, cut and paste events alone, in edit and read mode. Wrap them in a `contenteditable="false"` island. Nested `contenteditable` editors are still unsupported in edit mode (see the first bullet), and a field inside a closed shadow root is not recognized in edit mode. The check is exported as `is_form_field_event(event)`.
- In read mode (`editable` false) Svedit handles no beforeinput or composition events at all, so any editor your node components render in a read-only document works on its own.
- Copy and cut at a caret (a collapsed text or node selection) or with no selection do nothing: the clipboard keeps its content and the document is unchanged.
- When a click moves focus from a focusable element inside the canvas (an input, a `<summary>`) back into the text, the caret goes where the user clicked. Focus that returns by keyboard or from a script gets the model selection, as before.

### Mobile editing notes

These platform findings were verified on iOS 26 devices while working on keyboard handling. They explain choices in the library and the demos; keep them in mind before changing either.

- **No `interactive-widget` in the viewport meta.** iOS 26 Safari half-engages `interactive-widget=resizes-content`: on refocus taps it resizes the layout viewport mid-gesture (`innerHeight` 714 → 305 was observed), mangles nested `scrollTop` and blurs the canvas, which closes the keyboard. The demos leave the token out. Without it every browser uses its default: Chrome on Android has defaulted to `resizes-visual` since Chrome 108, like iOS Safari, so the keyboard overlays the layout viewport and only the visual viewport shrinks. The demo toolbars follow the visual viewport on all platforms, and Svedit's virtual keyboard check (`is_virtual_keyboard_active()`, which keeps modifier shortcuts from firing while an on-screen keyboard is open) compares the visual viewport with the layout viewport. With the token, Android shrinks both, so the check could not see the keyboard there (a reading of the code, not yet checked on an Android device).
- **No CSS keyboard geometry on iOS.** Through iOS 26.5 Safari has no VirtualKeyboard API and no `env(keyboard-inset-height)`. One `visualViewport` `resize` and `scroll` listener is the minimum for UI that docks above the keyboard.
- **No caret reveal into nested scrollers.** WebKit does not scroll a caret into view inside a nested scroll container. Scrolling at click time corrupts the tap, and delayed or debounced scrolls lose against iOS's own reveal, which runs against transient geometry while the keyboard animates. The `selectionchange` that commits the caret is the safe moment to scroll; never add a delayed scroll.
- **Safari's browser chrome.** Safari minimizes its bars only when the root document scrolls, and composites only root-document overflow behind its floating bars. `viewport-fit=cover` does not extend the layout viewport, and it makes `env(safe-area-inset-bottom)` span the floating tab bar, so the demos don't use it.
- **Empty caret rects.** A collapsed range reports an empty `getBoundingClientRect()` in Safari. Svedit's caret reveal measures the neighbouring character instead (at a soft line wrap that can be off by one line, which is fine for a reveal).

### Keeping stray DOM nodes out of the canvas

The selection mapping walks the DOM inside the contenteditable canvas, so the markup between a node array and its nodes must stay clean. The Svelte components are the reference implementation; React and Vue each have their own pitfalls:

- **React** inserts no comment or anchor nodes, so fragments and conditional rendering are safe. But JSX only strips whitespace-only text between elements on separate lines: a `{' '}` or text on the same line as an element becomes a real text node. Keep stray text nodes out of editable regions.
- **Vue** templates strip whitespace-only text between elements, but they keep HTML comments in development and render `v-if`/`v-for`/`<slot>` output inside fragments with anchor nodes. Keep comments out of editable regions and avoid `<slot />` and `v-for` directly between a node array's children. Svedit's own structural components (TextProperty, NodeArrayProperty, Node, CustomProperty, NodeGapMarkers) use render functions for exactly this reason.

### Consistent DOM structure across modes

`<NodeArrayProperty>` always renders a `.node-gap` element before each node, regardless of whether the editor is in edit or read-only mode. In edit mode, this is the full `<NodeGap>` component with anchor positioning, hit areas, and caret support. In read-only mode, it's a plain `<div class="node-gap"></div>`.

This means the DOM structure is identical in both modes:

```html
<!-- Same structure in edit and read-only mode -->
<div data-type="node_array">
	<div class="node-gap">...</div>
	<!-- First element is a node-gap -->
	<div data-type="node"><!-- first node --></div>
	<div class="node-gap">...</div>
	<div data-type="node"><!-- second node --></div>
	...
	<div class="node-gap">...</div>
	<!-- Last element is a node-gap -->
</div>
```

The `.node-gap` element uses `display: contents`, so it has no layout impact — it doesn't generate a box, doesn't affect flex/grid item counts, and doesn't consume space. It only serves as a DOM placeholder for consistent selector targeting.

Because `.node-gap` is always the actual first and last child, do not use `:first-child` or `:last-child` on nodes — they will never match. Use `:nth-child(1 of [data-type="node"])` and `:nth-last-child(1 of [data-type="node"])` instead.

CSS sibling selectors that target node adjacency only need one form:

```css
/* Works in both edit and read-only mode */
.node-text + .node-gap + .node-media {
	margin-block-start: 1rem;
}
```

For `:nth-child` selectors, use the `of <selector>` syntax to skip over `.node-gap` elements and count only nodes:

```css
/* Even nodes */
.list-node-array > :nth-child(2n of [data-type='node']) {
	background: var(--zebra-stripe);
}

/* Odd nodes */
.list-node-array > :nth-child(2n-1 of [data-type='node']) {
	background: var(--zebra-stripe);
}

/* Last node */
.list-node-array > :nth-last-child(1 of [data-type='node']) {
	border-bottom: none;
}
```

Without the `of` filter, plain `:nth-child(even)` would count `.node-gap` divs and produce incorrect results. The [`of <selector>`](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Selectors/:nth-child#syntax) form is Baseline 2023 and supported in all modern browsers.

### Node array CSS tokens

`<NodeArrayProperty>` renders a `[data-type="node_array"]` element. These CSS custom properties control how gaps and carets behave inside it:

**`--row`** — Tell Svedit whether a node array flows horizontally (`1`) or vertically (`0`). Gaps, carets, and markers all switch orientation accordingly. Defaults to `0` on the Svedit canvas. Set it on the node array or an ancestor:

```css
.my-horizontal-layout .grid-items {
	--row: 1;
	display: flex;
	flex-wrap: wrap;
}
```

(Inside scoped styles, reach the node array with `:global(.grid-items)` in Svelte or `:deep(.grid-items)` in Vue.)

A row can run in either direction. Gaps and markers follow `direction: rtl`, `flex-direction: row-reverse` and `flex-wrap: wrap-reverse` with no CSS of their own: each node array measures the direction of its flow once, from its first two nodes when they share a line and from its writing direction otherwise, and places its gaps and markers along it. To tell a wrap from the next node on the same line, Svedit compares the nodes' centres, so start-, centre- and end-aligned wrapping rows (`justify-content`) and rows of overlapping nodes (a fanned deck) are placed correctly. Two known limits: a node that starts and ends inside the node before it reads as a wrap, and a `flex-direction: row-reverse` row whose first two nodes do not share a line (a single node, or the second wrapped onto another line) runs the way its writing direction does (`direction`), so its gaps are mirrored until a second node joins the first one's line.

The flow is measured by a hidden element, `<div class="svedit-array-flow">`, that a node array renders as its first child while editing, as long as its owning node is near the viewport or holds the selection. It is absolutely positioned, so it is no flex or grid item and takes no space, but selectors such as `> :first-child` see it (they already saw a node gap before).

**`--node-caret-boundary`** — Edge gaps (before the first node, after the last) extend outward beyond the container to enlarge their click target. If the node array has neighboring elements (e.g. a preceding node or surrounding UI), the outward extension can overlap them:

```
Without --node-caret-boundary                  With --node-caret-boundary

: . . . . . . . . . . . . . . . :
: +---------------------------+ :             +-----------------------------+
: | Toolbar / UI              | : ← overlap   | Toolbar / UI                |
: +---------------------------+ :             +-----------------------------+
:                               :
:     edge gap (unbounded)      :   boudary → +-----------------------------+
: . . . . . . . . . . . . . . . :             | : . . . . . . . . . . . . : |
                                              | :   edge gap (clamped)    : |
  +---------------------------+               | : . . . . . . . . . . . . : |
  |  +---------------------+  |               |  +-----------------------+  |
  |  | First node          |  |               |  | First node            |  |
  |  +---------------------+  |               |  +-----------------------+  |
  |    gap between nodes      |               |    gap between nodes        |
  |  +---------------------+  |               |  +-----------------------+  |
  |  | Last node           |  |               |  | Last node             |  |
  |  +---------------------+  |               |  +-----------------------+  |
  +---------------------------+               | : . . . . . . . . . . . . : |
                                              | :   edge gap (clamped)    : |
: . . . . . . . . . . . . . . . :             | : . . . . . . . . . . . . : |
:     edge gap (unbounded)      :   boudary → +-----------------------------+
:                               :
: +---------------------------+ :             +-----------------------------+
: | Footer / UI               | : ← overlap   | Footer / UI                 |
: +---------------------------+ :             +-----------------------------+
: . . . . . . . . . . . . . . . :
```

Set `--node-caret-boundary` to the `anchor-name` of a parent element to clamp edge gaps to that element's edges:

```css
.editor-wrapper {
	anchor-name: --editor-boundary;
	padding: 24px;
}
.editor-wrapper [data-type='node_array'] {
	--node-caret-boundary: --editor-boundary;
}
```

When set, edge gaps clamp to the boundary element's edges instead. When not set, gaps extend to the containing block edge (default).

Since `--node-caret-boundary` inherits to nested node arrays, you may need to unset it on inner containers that should not be clamped:

```css
.inner-container [data-type='node_array'] {
	--node-caret-boundary: initial;
}
```

For per-axis control, use `--node-caret-boundary-x` (left/right) and `--node-caret-boundary-y` (top/bottom). They take precedence over `--node-caret-boundary` when set:

```css
.editor-wrapper [data-type='node_array'] {
	--node-caret-boundary-x: --editor-boundary;
}
```

**`--node-caret-extent`** — Across the flow axis (left and right in a column, top and bottom in a row) a gap and its marker span the node they belong to. Set `--node-caret-extent` to the `anchor-name` of another element to span that element's edges instead. A table whose rows are node arrays of cells names its frame, so the column gaps of every row run through the whole table:

```css
.table-frame {
	anchor-name: --table;
}
.table-frame .cells {
	--row: 1;
	--node-caret-extent: --table;
}
```

Set it on the node array (or on the node that owns it, with a class selector). `<Node>` resets it on every node, so an array nested inside a cell (a column of paragraphs) keeps spanning its own nodes. Along the flow nothing changes: gaps still sit between the cells. The named element must not be the gaps' containing block (do not give it `position: relative`); an in-flow wrapper inside the editor works.

**`--svedit-depth`** — Read-only. The nesting level of a node array, counted by Svedit in CSS: 0 on the document's top-level array, one more on each array nested inside a node. The gap chrome stacks by it (see below). Read it in your own rules too, for example to tint nested arrays while editing.

**`--node-caret-gap-z-index`** and **`--node-caret-marker-z-index`** — The stacking level of the gap hit areas (default 1) and of the markers (default 2). Svedit adds the array's `--svedit-depth` to both, so the gaps of a nested array lie above those of the arrays around it. A node that lifts itself above its siblings (the focused card of a fanned deck) has to stay below the gap hit areas of its array, or the gap on its seam cannot be clicked. Raise the two tokens on that array if the node needs more room.

**`--node-caret-thickness`**, **`--node-caret-symbol-mask`** and **`--node-caret-symbol-size`** — The thickness of the node caret (1px), the insertion symbol on a gap's dashed line as a mask image (a plus), and the symbol's size (5px). Svedit declares these three on `.svedit-canvas` (in the `svedit-defaults` cascade layer), so a value set on `:root` or any other ancestor of the canvas does not reach the gaps. Override them on `.svedit-canvas` or below:

```css
.svedit-canvas {
	--node-caret-thickness: 2px;
	--node-caret-symbol-size: 7px;
}
```

The other `--node-caret-*` tokens (colours, the edge gap, the minimum gap size, insets, the blink) have no declared default. They are read with a fallback and can be set on any ancestor; the full list is at the top of the `NodeGapMarkers` styles in each binding.

### Anchor names

Every node has a name that is unique in the document: its id, or `<id>__<k>` for a node the document references more than once, where the first copy in reading order keeps the bare id and later copies count from 1 (`node_key_of(session, path)`). A name does not change when nodes are inserted or removed elsewhere, which a path does, so the names are what the DOM carries:

| Element                 | Carries                                          | Helper                                |
| ----------------------- | ------------------------------------------------ | ------------------------------------- |
| Node                    | `id="<name>"`, `anchor-name: --n-<name>`         | `node_anchor_name(session, path)`     |
| Text or custom property | `anchor-name: --p-<name>__<property>`            | `property_anchor_name(session, path)` |
| Node array              | `data-array-id="<name>__<property>"`, `--a-<id>` | `array_anchor_name(session, path)`    |

Nodes and properties carry their anchor name only while they are near the viewport or hold the selection, since every anchor name costs each layout pass. Node ids must not contain `__`, which separates the parts of a name, or end with an underscore, and property names must start with a letter (see [Node IDs](#node-ids)); a document or schema that breaks these rules is rejected when it is validated. So a name splits at its first `__`, and since a property name cannot be a number, `<id>__<k>` is never the name of a property.

> **Breaking change.** No element carries a path any more, and the path-based anchor names are gone. See "No paths in the DOM" under [Other changes](#other-changes).

### Moving a node's anchor

Gaps, markers, the node caret and the selection outline position themselves against a node's anchor name (see [Anchor names](#anchor-names)), which they reference by name only. `<Node>` passes it as the inherited custom property `--node-anchor` and applies it with a zero-specificity rule, `anchor-name: var(--node-anchor)`. A node component can therefore move this reference box to a descendant in plain CSS. Do this when the node's own box is not where it takes part in the flow, for example a tab whose head sits in a strip while its panel spans the whole set:

```css
.tab {
	anchor-name: var(--node-box);
}
.tab > .tab-head {
	anchor-name: var(--node-anchor);
}
```

The gaps then sit between the heads. `--node-box` (`--box-<name>`) names the node element itself; it is applied only where a component asks for it, as above, because every anchor name costs the browser work on each layout pass. Use it as a `--node-caret-extent` target or to anchor your own overlays to the whole node.

Things to know:

- Both properties are set only while the node carries its anchor name (near the viewport, holding or surrounding the selection, or one of the first two nodes of its array) and are `none` otherwise, so a far node never borrows its parent's name.
- The element that takes the reference box must be a plain element of yours. `<TextProperty>` and `<NodeArrayProperty>` carry anchor names of their own, so wrap them in a `<div>` and name that.
- Like the node itself it should be `position: static`.
- The selection outline and the node caret follow the reference box. Selecting a tab outlines its head; deleting it still deletes the whole tab.

### Nested arrays while editing

Deeply nested structures put the gaps of many node arrays on one screen. A container without padding puts the edge gaps of its inner array (before the first node, after the last) on the same line as a gap of the array around it. Svedit keeps the levels apart without help from your components, the same way in all three bindings:

- **Gaps between two nodes always show.** An insertion point is there wherever the selection is, so the chrome does not come and go with the caret. One exception: a gap beside the node that holds the selection steps back while its array is not active, because an edge gap of the active array inside that node may sit on the same line.
- **One active array per axis.** The active array is the innermost one the selection is in: a text caret in a list item makes the list active, a node caret the array it is on. The nearest enclosing array that flows the other way is active too, so in a table a cell activates its row's cells and the table's rows. While nothing is selected, the top-level array is active.
- **Edge gaps hide only where they can collide.** An edge gap can share its line only with a gap of an enclosing array that flows the same way. Such an array shows its edge gaps only while it is active. A row of buttons inside a column keeps its edge gaps at all times. Which way an array flows is read from `--row` in CSS, so a layout that turns from a row into a column at a breakpoint changes sides with it.
- **An empty array always shows its placeholder**, since that is its only way in.

A hidden gap is still reachable. A click on the empty space of an array, or of a node around its arrays, lands in the gap there. Escape selects the parent (`SelectParentCommand`). The arrow keys walk the positions where levels meet, one level per press, when you bind `LevelStepCommand` as the demos do (see [Built-in document commands](#built-in-document-commands)).

Dashed lines share one colour in every state, `--editing-stroke` (the text colour at 25% by default), and the position holding the node caret takes the editing colour. There is no hover state. The pointer over a gap is the text cursor.

### Overlapping nodes

Nodes that overlap in a row or a column (a fanned deck of cards, shingled sheets) leave no whitespace for a gap. The gap and its marker then sit on the seam one sees: the leading edge of the next node, which is painted over the previous one. Lift the node that holds the selection, and selected nodes, above their siblings, and Svedit moves the seam after a lifted node to that node's trailing edge:

```css
.deck {
	--row: 1;
	display: flex;
	--node-caret-gap-z-index: 2;
	--node-caret-marker-z-index: 3;
}
.deck > .card:is([data-holds-selection], [data-selected]) {
	z-index: 1;
}
```

Nodes are `position: static`, so `z-index` applies to them only as flex or grid items, which the nodes of such an array are. A gap's hit area is stacked at `--node-caret-gap-z-index` (1 by default) plus the array's `--svedit-depth`, which is 0 in a top-level array. A node lifted to the same level is painted over the gap before it, since it comes later in the DOM, and that gap can then not be clicked where the two overlap. Keep the lift below the hit areas: raise the two tokens on the array, as above, or lift by less than the array's hit areas have.

Svedit places the seam by these two attributes, so lift exactly them, and give every selected node the same lift: of two selected neighbours the later one is painted on top.

### Gap and marker class names

The gap chrome is yours to style, and these class names are stable across the bindings:

- `.node-gap` carries `gap-before` (the gap before the first node) or `gap-after`, plus `last` on the gap after the last node and `empty` for the only gap of an empty array. Its hit area is the `.svedit-selectable` inside it.
- `.gap-marker` carries `gap-mid`, `gap-edge` or `gap-empty`, plus `first` and `last` by its position (the marker before the first node, after the last; an empty array's marker carries both) and `active` on the marker that holds the node caret.

A layout where position carries the meaning (a pinboard that places children in cells, a canvas that places them at coordinates) usually wants no gaps and owns insertion itself. Hide the gaps and markers between and around the nodes and render your own targets, which run the same transactions an inserter runs:

```css
.pinboard > .node-gap .svedit-selectable,
.pinboard > .gap-marker:not(.gap-empty) {
	display: none;
}
```

An empty array keeps its placeholder this way: its hit area lies inside `.empty-node-placeholder`, which the first selector does not reach, and `.gap-marker.gap-empty` draws its dashed outline. To keep an append point too, leave out the last gap: `.pinboard > .node-gap:not(.gap-after.last) .svedit-selectable` and `.pinboard > .gap-marker:not(.gap-empty, .gap-edge.last)`.

The markers are always direct children of the array. A gap is one too, unless a mark wraps its node (an array with `mark_types`): that gap is a child of the mark's element, so add a selector for it.

### Styles

The CSS classes Svedit adds are the same in all bindings: `svedit`, `svedit-canvas`, `svedit-selectable` on the editor, `node-<type>` plus the mark/annotation range classes on every node wrapper, `node-gap`, and the `[data-type]`, `[data-node-id]` and `[data-array-id]` attributes. How you write your own component styles differs:

- **Svelte:** `<style>` blocks are scoped per component; use `:global(...)` to reach into Svedit's markup.
- **React:** there are no scoped styles. Each component imports a colocated `.css` file, and selectors are qualified with a component-specific class (for example `.node-heading_1 > .text`). The `node-<type>` class that `<Node>` adds is the natural hook for this.
- **Vue:** `<style scoped>` adds a `data-v-*` attribute to the last compound selector; use `:deep(...)` where Svelte would use a trailing `:global()`, and an unscoped `<style>` block for rules that must be global. The library's toolbar styles are global because the toolbar's reusable snippets are functional components, which don't carry the parent's scope id.

## Framework differences at a glance

Everything about the document, schema, session, transactions, transforms, commands, keymaps, clipboard payload and CSS tokens is shared. This is what changes per binding:

| Concern                        | Svelte (`svedit`)                         | React (`@svedit/react`)                                                | Vue (`@svedit/vue`)                                       |
| ------------------------------ | ----------------------------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------- |
| Styles                         | bundled with the components               | `import '@svedit/react/svedit.css'`                                    | `import '@svedit/vue/svedit.css'`                         |
| Session reactivity             | one `$state` signal per session key       | plain fields notifying a `Store`; `useSyncExternalStore` subscriptions | one `shallowRef` per session key, session marked raw      |
| Reading session state          | read inside `$derived`/`$effect`/template | `useSvedit(selector)`, `useNode(path)`, `useSnapshot`, `useVersion`    | read inside `computed`/`watchEffect`/template             |
| Editor context                 | `getContext('svedit')`                    | `useSveditContext()` (context object `SveditContextObject`)            | `inject('svedit')`                                        |
| Key mapper                     | `setContext('key_mapper', km)`            | `<KeyMapperContext.Provider value={km}>`                               | `provide('key_mapper', km)`                               |
| `editable` flag                | `bind:editable`                           | `editable` + `on_editable_change`                                      | `v-model:editable`                                        |
| `focus_canvas()`               | `bind:this={svedit_ref}`                  | `ref={svedit_ref}` (`SveditHandle`)                                    | template `ref`                                            |
| Class prop                     | `class`                                   | `className`                                                            | `class`                                                   |
| Inline styles                  | `style` string                            | `style` object                                                         | `style` string or object                                  |
| Node content / mark children   | `children` snippet                        | `children`                                                             | default slot (render function for node-array marks)       |
| Element attachments            | `{@attach}`                               | `useAttach(key, fn)`                                                   | `v-attach` (`vAttach`)                                    |
| Memoized derived command state | `$derived` field                          | `derived(session, fn)` behind a getter                                 | `computed` behind a getter                                |
| Waiting for the DOM            | `tick()`                                  | next task (`await new Promise((r) => setTimeout(r, 0))`)               | `nextTick()`                                              |
| DOM pitfalls in the canvas     | reference implementation                  | `{' '}` / same-line text becomes a text node                           | comments in dev, `v-if`/`v-for`/`<slot>` fragment anchors |

## Upgrading from 0.16

Most additions are opt-in. These changes can affect an existing app:

### Migration: positioned node arrays

Earlier versions of the demos put `position: relative` on a node array whose empty placeholder is `position: absolute`, and apps copied that pattern. Move that `position: relative` to a wrapper element around the array. While the array is empty both work the same; but a positioned array that holds nodes (for example when the rule is not limited to the empty state) keeps the gaps and markers before its first and after its last node inside its own box, where they can lie over those nodes. The demo's `Story` wraps its buttons this way:

<details open>
<summary>Svelte</summary>

```svelte
<div class="buttons-wrap" class:empty={!has_buttons}>
	<NodeArrayProperty class="buttons{has_buttons ? '' : ' empty'}" path={[...path, 'buttons']} />
</div>

<style>
	.buttons-wrap.empty {
		position: relative;
	}
	.buttons-wrap :global(.buttons.empty .empty-node-placeholder) {
		position: absolute;
	}
</style>
```

</details>

<details>
<summary>React</summary>

```jsx
<div className={`buttons-wrap${has_buttons ? '' : ' empty'}`}>
	<NodeArrayProperty
		className={`buttons${has_buttons ? '' : ' empty'}`}
		path={[...path, 'buttons']}
	/>
</div>
```

```css
.story .buttons-wrap.empty {
	position: relative;
}
.story .buttons.empty .empty-node-placeholder {
	position: absolute;
}
```

</details>

<details>
<summary>Vue</summary>

```vue
<template>
	<div class="buttons-wrap" :class="{ empty: !has_buttons }">
		<NodeArrayProperty :class="['buttons', { empty: !has_buttons }]" :path="[...path, 'buttons']" />
	</div>
</template>

<style scoped>
.buttons-wrap.empty {
	position: relative;
}
.buttons-wrap :deep(.buttons.empty .empty-node-placeholder) {
	position: absolute;
}
</style>
```

</details>

### Other changes

- **The editor is the containing block of its overlays.** `.svedit` is now `position: relative`. Absolutely positioned overlays inside it resolve their insets and position fallbacks against the editor's box instead of the viewport, and scroll with it in a scrolling pane. Use `position: fixed` for an overlay that should stay relative to the viewport (see the `overlays` entry under [Config](#config)).
- **No paths in the DOM.** `data-path`, `data-gap-array-path` and `data-gap-offset` are removed without a deprecation period, and so are the path-based anchor names (`--<serialized path>`). Rewriting them on every element after an insert is what made editing at the top of a large document slow. Use `context.path_of(element)` and `context.element_at(path)` (see [DOM access in commands](#dom-access-in-commands)) instead of reading or querying the attributes, and the helpers under [Anchor names](#anchor-names) for anchor names.
- **Custom gap components register their element.** A custom `node_gap` or `node_gap_markers` component that rendered `data-gap-array-path` and `data-gap-offset` now calls `register_gap` or `register_marker` on the editor context's `dom_index` (see `system_components` under [Config](#config)). Without that the editor cannot place a node caret in it.
- **`warn_duplicate_paths` is removed** from the core exports. The editor itself warns when one path is rendered twice.
- **The node caret and the insertion symbol.** The node caret is 1px thick and has no halo (set `--node-caret-shadow` to bring one back). The plus on a gap's dashed line is a 5px mask image, `--node-caret-symbol-mask`, where it was two gradients. `--node-caret-symbol-stroke` is removed: to change the stroke, set `--node-caret-symbol-mask` to an image of your own.
- **Caret tokens are declared on the canvas.** `--node-caret-thickness`, `--node-caret-symbol-mask` and `--node-caret-symbol-size` are declared on `.svedit-canvas`. A value set on `:root` no longer reaches the canvas: override them on `.svedit-canvas` (see [Node array CSS tokens](#node-array-css-tokens)).
- **Idle edge gaps of nested arrays are hidden.** The gaps before the first and after the last node of an array nested in an array that flows the same way show only while the array is active (see [Nested arrays while editing](#nested-arrays-while-editing)).
- **The cursor over a gap is the text cursor.** It was the pointer.
- **A hidden first child in node arrays.** While editing, a node array near the viewport or around the selection renders `<div class="svedit-array-flow">` as its first child (see [Node array CSS tokens](#node-array-css-tokens)).
- **Splice ops.** History entries and change events can contain `splice` ops. Hosts that read the ops in `session.history` or `on_change` must handle them, or replay them with `apply_ops` (see [Splice ops](#splice-ops)).
- **Inserters are optional.** `break_text_node` and `insert_default_node` used to throw `No inserter function available for node type '…'` when the target type had no inserter. They now build the node from schema defaults. `insert_default_node` in an array without a default type now returns `false` with a warning instead of throwing.
- **Schema checks.** `validate_document_schema` rejects mark and annotation types in `node_types`, and `validate_document` rejects reference cycles. Documents that relied on either no longer load.
- **Stricter ids and property names.** A node id must not end with an underscore, and a schema property name must not start with one (see [Node IDs](#node-ids)). `validate_document` and `validate_document_schema` reject documents and schemas that break these rules, and so does the `Session` constructor: rename such ids and properties before loading. A `generate_id` whose alphabet contains `_` must not return an id that ends with it.
- **Anchor names in React and Vue.** Like Svelte, the React and Vue editors now name nodes, properties and node arrays only near the viewport or around the selection. Overlays that anchored to a far node by name find no anchor; anchor them to the selection (see the `overlays` entry under [Config](#config)).
- **Dev reload hold.** In `vite dev` an editor with edits now holds hot updates until you reload (see [Edits survive code changes in development](#edits-survive-code-changes-in-development)); opt out with `hold_dev_reloads: false`.

## Developing Svedit

Development requires Node.js 20.19 or newer and pnpm. The repository is a pnpm workspace; the bindings alias `@svedit/core` to its source in dev and tests, so no build step is needed between core changes and seeing them in a demo.

### How the core stays framework-free

Session state lives in plain fields on a small `Store`. Every read tracks a key, every write notifies the keys it
changed, and derived values (`selected_node`, `active_mark`, …) are memoized and remember which keys they read.
Besides one key per field (`doc`, `selection`, `history`, …), the session tracks fine-grained keys per node, so an
edit in a large document only wakes the readers of what it changed:

- `node:<id>`: the node object, read by `session.get(path)` for every node along the path
- `type:<id>`: the node's type
- `slot:<id>:<property>:<index>`: the node id at an index of a node array, so inserting or deleting a node only
  re-evaluates the paths at and after the change
- `focus:<id>`: the selection while it lies in the node, read by `session.selection_in(path)` and
  `session.selection_at(path)`, so moving the caret only wakes the nodes it enters, moves in or leaves

A binding plugs its reactivity in through a `Tracker`:

- **Svelte** keeps one `$state` signal per key, so `session.get(path)` inside a `$derived`, `$effect` or template
  depends on exactly the keys of the nodes along the path.
- **Vue** keeps one `shallowRef` per key and marks the session raw.
- **React** subscribes with `useSyncExternalStore` through `useSvedit` / `useSnapshot` and compares snapshots.
  `useSvedit` remembers the keys its selector read and skips changes that touch none of them.

What is still implemented once per framework: the components (editor, node, node array, text property, gaps, markers),
the node visibility registry and the element attachment helpers. Versions of core and bindings move in lockstep; the bindings depend on `@svedit/core` via `workspace:*`.

### Commands

```bash
pnpm install
pnpm dev            # all three demos on http://localhost:5173 (/, /react/, /vue/) with the switcher, hot reload
pnpm dev:site       # same as pnpm dev
pnpm dev:svelte     # http://localhost:5173/
pnpm dev:react      # http://localhost:5173/react/
pnpm dev:vue        # http://localhost:5173/vue/
pnpm check          # type-check all packages
pnpm lint           # prettier + eslint, all packages, plus pnpm lint:styles, lint:css-values and lint:row-resets
pnpm lint:styles    # fails if a component's styles drifted apart between the bindings
pnpm lint:css-values # fails on a comment inside a CSS declaration value in a library style
pnpm lint:row-resets # fails when the column resets of the gap markers' row quantities are wrong
pnpm test           # the core and the three binding suites in headless Chromium (plus a Svelte server-render test in Node), one package at a time
pnpm test:headed    # the same with the browser window visible
pnpm build:lib      # publishable builds into each package's dist/
pnpm build:site     # the demos, assembled into site/ (see below)
pnpm preview        # serve site/ the way Vercel does
pnpm preview:site   # same as pnpm preview
pnpm perftest       # headless Svelte vs React vs Vue benchmark, prints a table
```

`pnpm dev` (alias of `pnpm dev:site`) runs the whole site in dev mode on one origin: the SvelteKit dev server proxies `/react` and `/vue` to the other two Vite servers (ports passed through `SVEDIT_REACT_PORT` / `SVEDIT_VUE_PORT`), websockets included. Inside a package, `pnpm dev`, `pnpm build`, `pnpm preview`, `pnpm check`, `pnpm test:unit` (watch mode) and `pnpm test` (single run) work as usual.

### Running tests

The browser tests exercise real browser focus, selection, and keyboard behavior. `pnpm test` runs them in a
headless Chromium that Playwright launches and controls, so you can keep working while they run. Each package's
`pretest` script installs that browser the first time (`playwright install chromium`, about 150 MB) and is a
quick no-op afterwards.

`pnpm test:headed` runs the same suites with the browser window visible, which helps when debugging a failing
test. Don't click inside that window or open its DevTools while the tests run, as that can move focus away from
the editor under test. Both commands also work inside a single package.

When changing core behaviour, run all four test suites: a change that is fine for one framework's reactivity
can break another's.

Each binding also runs a server-rendering test in a second vitest project (`ssr`, a node environment without a DOM, see the package's vitest config). It renders the editor with `svelte/server`, `react-dom/server` or `vue/server-renderer` and checks that the document comes out complete, so code that only works in a browser fails in `pnpm test` instead of only in the prerendered build. `pnpm test`, at the root or in a package, runs it along with the browser suites; `pnpm exec vitest --run --project ssr` inside a binding's package runs it alone.

#### Exercise sweep (opt-in)

The Svelte suite holds an exercise sweep over the demo document (`packages/svelte/src/test/exercise.ts`). At the end of text properties it presses Enter through the keymap, types and deletes through `beforeinput`, and at node carets it presses Enter and deletes single nodes, undoing each step. After every step it checks the rendered view against the model (ids, paths, gaps, text, anchor names), the focused property and DOM caret against the selection, and fails on console errors or `[svedit]` warnings.

That sweep over the whole demo document is skipped unless `VITE_EXERCISE` is set. Two smaller runs of the same exercise are part of `pnpm test`: `doc_exercise.svelte.test.ts` (the playground and the demo, one position per structural context) and `lab_exercise.svelte.test.ts` (the perftest lab's document with shared nodes, at every position).

```sh
# One position per structural context, an array's first and last offsets (about 2s)
VITE_EXERCISE=1 pnpm --filter svedit exec vitest run --project browser src/test/exercise.svelte.test.ts
# Every text property and every array offset (about 6s)
VITE_EXERCISE=every pnpm --filter svedit exec vitest run --project browser src/test/exercise.svelte.test.ts
```

### Style lints

`pnpm lint:styles` (`scripts/check_style_drift.mjs`) keeps the component styles of the three bindings in sync. Svelte and Vue's scoped rules must match selector for selector. React rules and Vue's unscoped rules are matched to a Svelte rule by their declarations, and their selectors must keep its qualifiers: the same `:not(...)` arguments and pseudo-classes or pseudo-elements, and every class and attribute of the Svelte selector. A hand-qualified selector may add classes, attributes and combinators (for example `[data-type='property'] > .property-selectable`), but it must not drop or change a qualifier. Classes the React port renames on purpose (`.caret` becomes `.svedit-caret`) are listed in the script.

`pnpm lint:css-values` (`scripts/check_css_value_comments.mjs`) fails when a library style source (any `.svelte`, `.vue` or `.css` file under `packages/*/src/lib`) has a comment inside a CSS declaration value, between the declaration's `:` and its `;`. Svelte's CSS parser reads a value up to its `;` without skipping comments, so an apostrophe or a `;` in such a comment breaks apps that compile the library's components with an older Svelte. Put the comment above the declaration and say which branch of a `min()`, `max()` or `calc()` it is about.

### Checking gap chrome changes

`lint:styles` proves that the three copies of the gap chrome CSS read the same. The gap oracle checks what they render: it records the box and about 60 computed paint properties of every gap marker, gap hit area, node caret, selection overlay and empty-array placeholder (including their `::before` and `::after` boxes) over the demo document, at rest and in a few selection states. A value-preserving CSS rewrite leaves a capture identical; a slip shows up as one moved or repainted box.

The capture is opt-in: it runs only when `VITE_ORACLE` names the run, and writes one JSON file per state to `.vitest/oracle/<binding>/<run>/` at the repository root (ignored by git).

```bash
VITE_ORACLE=before pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
# make the change
VITE_ORACLE=after pnpm --filter svedit exec vitest run src/test/oracle_capture.svelte.test.ts
node scripts/oracle_diff.mjs .vitest/oracle/svelte/before .vitest/oracle/svelte/after
```

The Svelte capture also records the playground and the nesting lab, to `.vitest/oracle/svelte/<run>-playground/` and `.vitest/oracle/svelte/<run>-lab/`. They hold the layouts the demo has none of: decks, stacks, wrapping rows, a table, arrays nested five deep. Diff each pair of directories on its own.

React and Vue have the same capture over the demo document (`pnpm --filter @svedit/react exec vitest run src/test/oracle_capture.test.ts`, likewise `@svedit/vue`). All three also record the documents of the shared nesting fixture (`packages/demo-shared/src/nesting_fixture.ts`), to `.vitest/oracle/<binding>/<run>-fixture/`. All three use the same document, a 1280x900 viewport, the bundled JetBrains Mono, culling off, transitions and animations off and the brand colours pinned, so captures also compare across bindings: `node scripts/oracle_diff.mjs .vitest/oracle/svelte/main .vitest/oracle/react/main --ignore class`. Pass `--ignore class` there, because the node caret's class differs by design (`caret` in Svelte and Vue, `svedit-caret` in React).

`oracle_diff.mjs` counts the differences by box kind and property (`--detail N` prints examples, `--ignore prop,prop` skips properties) and exits 1 when the captures differ, so it can gate a script. A box is keyed by its array's id (`<owner node id>__<property>`) and its slot among the array's nodes, and a capture records what an anchor points at instead of the anchor's name, so two builds that name their elements differently still compare. Captures depend on the browser's layout engine; compare runs from the same machine and browser. `scripts/gap_oracle.js` also works pasted into a browser console (`__oracle_capture()`, `__oracle_save_base()`, `__oracle_check()`).

### Playground and labs

Three Svelte routes exist for working on the gap chrome. They are not part of the React and Vue demos:

- `/playground`: one block per kind of layout that strains the gap model (tabs, decks, a carousel, a table, a pinboard, a canvas, nested sections, wrapping rows). Add `?nocull` to position every gap on the page at once, which is slow and meant for measuring. The demo at `/` takes `?nocull` too.
- `/lab/nesting`: sections nested six deep with no padding, where the gaps of several levels meet on one line.
- `/perftest/lab`: one large generated document for timing a single interaction, see [`MEASURING.md`](packages/demo-shared/src/perftest/MEASURING.md).

How the gap chrome works, what it must never do and how to verify a change is in [`docs/insertion-geometry.md`](docs/insertion-geometry.md).

### Measuring how large gap CSS substitutes

A custom property is not evaluated where it is declared: the browser substitutes its text into every declaration that reads it and walks the result on every layout pass. Chains of intermediates multiply, so check an inset's substituted size before trusting a rewrite of the gap CSS. A few thousand characters per inset is the bar.

```sh
node scripts/css_expand.mjs packages/svelte/src/lib/NodeGap.svelte \
  packages/svelte/src/lib/NodeGapMarkers.svelte gap-marker gap-mid -- left right --max 5000
```

Pass every file whose rules apply to the element: they are read in the order given, as one style sheet. A marker's insets are declared in `NodeGap.svelte` and its `--_near` and `--_far` in `NodeGapMarkers.svelte`, so either file alone fails or under-reports. The classes name the element; every rule that applies to them contributes its declarations (by importance, specificity and order). A rule inside `@container style(--name: value)` counts only when `--define` gives that name that value, so a column's insets are read with `--define --row=0` and a row's without it. Pass `START END` after a single file to read only a line range, which you need when a file states a property once per `@media` or size `@container` condition, because those conditions are ignored. Names the rules do not define (inline style variables, inherited properties) are listed as unresolved and expand to their fallback or `0`; give them values with `--define --name=value`. Selector lists inside `:is()`, `:where()`, `:global()` and `:deep()` count as alternatives, as in a top-level list. `--max N` exits 1 when an expansion is longer than N characters or when no matching rule declares a property, so a selector the script cannot match never passes, `--json` prints one object per property, and `--wrap` puts each substitution in parentheses. The script is a development aid and not part of `pnpm lint`.

### Publishing

The bindings depend on `@svedit/core` with `workspace:*`, which only pnpm rewrites to the real version when packing. Publish with pnpm, never with `npm publish`, and publish the core before the bindings. Keep the versions in lockstep; a consumer that ends up with two copies of `@svedit/core` gets two `Store` classes, and `derived()` cannot tell them apart.

```bash
pnpm version:set 0.16.0   # set one version on the root and every package
pnpm publish:check        # pack the packages, install them into fresh Svelte, React and Vue apps, type-check, build and render
pnpm publish:all          # pnpm -r publish --access public, in dependency order
```

Each package builds itself through its `prepack` script, which also swaps in this README (with relative links rewritten to GitHub URLs), so npm shows the full documentation for every package; `postpack` puts the short package README back. If a publish is interrupted between the two, `publish:all` and `publish:check` restore it first (`node scripts/npm_readme.mjs restore-all`).

### The demo site

`pnpm build:site` builds the three demos and assembles one static site:

```
site/          <- packages/svelte/build  (SvelteKit, prerendered)
site/react/    <- packages/react/build   (Vite, base /react/)
site/vue/      <- packages/vue/build     (Vite, base /vue/)
```

The React and Vue demos are served under `/react/` and `/vue/` in dev too (`base` in their vite configs); static asset URLs in demo code go through `import.meta.env.BASE_URL`.

`vercel.json` deploys that directory: clean URLs for the prerendered Svelte pages and SPA fallbacks for
`/react/*` and `/vue/*`. Point a Vercel project at this repository and it builds with `pnpm build:site`,
so `svedit.dev`, `svedit.dev/react` and `svedit.dev/vue` come out of one deployment.

### Performance comparison

`/perftest` runs the same benchmark suite against the Svelte, React and Vue editors and shows a comparison
table: initial render, caret moves, typing, Enter, relayout, scrolling, pasting, deleting and undoing, at the
document sizes you pick. Each framework runs in its own iframe (a harness route: `/perftest/harness`,
`/react/perftest/harness`, `/vue/perftest/harness`), one at a time, with the order rotated every round.
Every step is timed until the framework has updated the DOM (Svelte and React: `flushSync`, Vue:
`nextTick`), and the suite checks that the DOM really changed.

Compare production builds only: run `pnpm build:site && pnpm preview:site` and open `/perftest`, or run
`pnpm perftest` for a headless run that prints a Markdown table (options: `--nodes 200,1000`,
`--rounds 5`, `--benches type,enter`, `--json results.json`, `--no-build`). The headless run needs
Playwright's Chromium once: `cd packages/core && pnpm exec playwright install chromium`. The suite lives in
`packages/demo-shared/src/perftest`. For measurements outside the suite (layout cost, a single change),
follow [`MEASURING.md`](packages/demo-shared/src/perftest/MEASURING.md) there.

### Beyond the README

The source code is compact and readable. We encourage you to explore it. The files in `packages/core/src/lib` and each binding's `src/lib` are the library code, while the files in each binding's `src/routes` are example code you can copy and adapt to your needs.

## Contributing

Contributions are very welcome! Bug reports, bug fixes, and small PRs (a couple of lines of code) don't need any ceremony — just go for it. What follows applies to larger changes and new features.

I take long-term maintainability very seriously. Much like the SQLite project, I prioritize minimalism and code quality over features. This means I may decline pull requests — even good ones — if they don't fit my vision for Svedit at a given point in time. I'll always try to articulate my reasons, but sometimes it comes down to intuition more than logic. Please don't take it personally — it doesn't mean your idea is bad, just that I don't see it belonging in core right now.

### How to contribute a feature

1. **Start with your requirements.** Open an issue describing what you need and why. Wait for a green light that this is something that belongs in core before writing code.
2. **Explore approaches.** For non-trivial features, there may be multiple ways to solve the problem. Discuss trade-offs before committing to one direction — I may ask you to explore alternatives first.
3. **Prove feasibility.** Make a small PR that solves the root of the problem — no optimizations, no UX polish. This lets me evaluate the impact on the library and give you early feedback if your approach conflicts with Svedit's design decisions.
4. **Plan the finish.** Once feasibility is approved, outline the remaining steps and wait for another green light. Then we iterate together until it's ready to merge.

**Please don't work on a feature for a long time without checking in regularly.** I have a much lower tolerance for complexity than most developers, and I need to be able to digest changes in small pieces. Going off and making a large rewrite without involving me will likely be frustrating for both of us.

### Sponsorship

Another great way to help is to donate or sponsor the project, so I can buy more dedicated development time. Email me at michael@letsken.com.

## Beta version

It's still early. Expect bugs. Expect missing features. Expect the need for more work on your part to make this fit for your use case.

## Credits

Svedit is made by [Michael Aufreiter](https://michaelaufreiter.com) (maintainer) and [Johannes Mutter](https://mutter.co) (design and engineering). Illustrations and icons are hand-crafted by Johannes. Released under the MIT license.
