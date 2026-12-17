/**
 * The document-class era (2025-08-19 to 2025-11-25): a single SvelteKit
 * package (npm, adapter-auto) whose editor model is a `Document` class from
 * 'svedit', renamed to `EditorState` in the last two commits. The model is used
 * directly as the session; the Svedit prop is `doc`, later `editor_state`.
 *
 * The patch adds a prerendered route, src/routes/bench-harness, that mounts
 * the editor the way the demo does (the demo's schema and config, the
 * key_mapper context where KeyMapper exists) and adapts the suite's document
 * to the era's schema at runtime: array or object serialized docs, tuple or
 * object annotated text, schemas with or without a `properties` wrapper, and
 * the mandatory page hero of the older commits.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROUTE = 'src/routes/bench-harness';
const SITE = '.bench-site';

/** The harness page, specialised at patch time to what the tree has. */
function harness_page({
	model_class,
	svedit_prop,
	has_key_mapper,
	array_format,
	tuple_text,
	validate
}) {
	return `<script>
	import { flushSync, setContext } from 'svelte';
	import * as svedit from 'svedit';
	import { document_schema, document_config } from '../create_demo_doc.js';

	// Benchmark harness: the editor and nothing else, mounted as the demo does

	const Svedit = svedit.Svedit;
	const Model = svedit.${model_class};
	const ARRAY_FORMAT = ${array_format};
	// Annotated text as a [text, annotations] tuple, else { text, annotations }, whatever the type is called
	const TUPLE_TEXT = ${tuple_text};

	${
		has_key_mapper
			? `const key_mapper = new svedit.KeyMapper();
	setContext('key_mapper', key_mapper);`
			: 'const key_mapper = null;'
	}

	let model = $state.raw(null);
	let mount_key = $state(0);
	let svedit_ref = $state();
	let wrapper;

	// ===== Schema adaptation =====

	const props_of = (type) => {
		const definition = document_schema[type];
		if (!definition) return null;
		return definition.properties ?? definition;
	};
	const STORY_LAYOUTS = ['image-left', 'image-right', 'stacked'];

	function to_text(value) {
		const content = typeof value === 'object' && value !== null ? (value.content ?? value.text ?? '') : (value ?? '');
		return TUPLE_TEXT ? [content, []] : { text: content, annotations: [] };
	}

	function default_value(definition) {
		if (definition.default !== undefined) return structuredClone(definition.default);
		switch (definition.type) {
			case 'string':
				return '';
			case 'integer':
			case 'number':
				return 1;
			case 'boolean':
				return false;
			case 'datetime':
				return '2026-01-01T00:00:00.000Z';
			case 'annotated_string':
			case 'annotated_text':
				return to_text('');
			case 'node':
				return undefined;
			default:
				// Primitive arrays and node arrays
				return [];
		}
	}

	/** One node of the suite's format in this era's format. */
	function convert_node(node) {
		let type = node.type;
		const source = { ...node };
		if (!document_schema[type] && (type === 'paragraph' || type === 'heading_2')) {
			// Text layouts here: 1 paragraph, 2 to 4 headings 1 to 3
			source.layout = type === 'paragraph' ? 1 : 3;
			type = 'text';
		}
		const props = props_of(type);
		if (!props) throw new Error(\`bench harness: no node type \${node.type} in this schema\`);
		if (type === 'button' && !props.content && props.label && source.label === undefined) source.label = source.content;
		const result = { id: node.id, type };
		for (const [name, definition] of Object.entries(props)) {
			if (!definition || typeof definition !== 'object' || !definition.type) continue;
			const value = source[name];
			let converted;
			if (value === undefined) converted = default_value(definition);
			else if (definition.type === 'annotated_string' || definition.type === 'annotated_text') converted = to_text(value);
			else if (definition.type === 'node_array') converted = Array.isArray(value) ? [...value] : [...(value.nodes ?? [])];
			else if (definition.type === 'integer' && typeof value === 'string') {
				// List layouts here: 3 is decimal-leading-zero, like the generated list
				const index = STORY_LAYOUTS.indexOf(value);
				converted = type === 'list' ? (value === 'decimal-leading-zero' ? 3 : 1) : index >= 0 ? index + 1 : 1;
			} else converted = value;
			if (converted !== undefined) result[name] = converted;
		}
		return result;
	}

	function references(node) {
		const ids = [];
		for (const [name, definition] of Object.entries(props_of(node.type) ?? {})) {
			if (definition?.type === 'node_array') ids.push(...(node[name] ?? []));
			else if (definition?.type === 'node' && node[name]) ids.push(node[name]);
		}
		return ids;
	}

	/** The suite's document ({ document_id, nodes }) in this era's format and schema. */
	function prepare_document(doc) {
		const nodes = {};
		for (const node of Object.values(doc.nodes)) nodes[node.id] = convert_node(node);
		const root = nodes[doc.document_id];
		// Older pages have a mandatory hero
		const hero = props_of(root.type)?.hero;
		if (hero?.type === 'node' && !root.hero) {
			const hero_node = convert_node({ id: 'perf_hero', type: 'hero', title: 'Performance', description: 'A generated document', image: '' });
			nodes[hero_node.id] = hero_node;
			root.hero = hero_node.id;
		}
		if (!ARRAY_FORMAT) return { document_id: doc.document_id, nodes };
		// An array of nodes, children before parents, the root last
		const ordered = [];
		const visited = new Set();
		const visit = (id) => {
			if (visited.has(id) || !nodes[id]) return;
			visited.add(id);
			for (const child of references(nodes[id])) visit(child);
			ordered.push(nodes[id]);
		};
		visit(doc.document_id);
		return ordered;
	}

	// ===== Operations that differ from the suite's defaults =====

	/** Node arrays are plain arrays and text is a tuple or { text }: present them as the suite expects. */
	function get(session, path) {
		const value = session.get(path);
		if (Array.isArray(value)) {
			if (value.length === 2 && typeof value[0] === 'string' && Array.isArray(value[1])) {
				return { content: value[0], annotations: value[1] };
			}
			return { nodes: value };
		}
		if (value && typeof value === 'object' && typeof value.text === 'string' && Array.isArray(value.annotations) && !value.type) {
			return { content: value.text, annotations: value.annotations };
		}
		return value;
	}

	/** Enter in a text node, as the era's Svedit does it. */
	function break_text_node(session) {
		const command = session.commands?.break_text_node;
		if (command) return command.execute();
		if (typeof svedit.break_text_node !== 'function') throw new Error('bench harness: no break_text_node in this era');
		const tr = session.tr;
		svedit.break_text_node(tr);
		session.apply(tr);
	}

	/** Paste: build the nodes where the transaction can, else insert the node objects. */
	function insert_nodes(session, ids, nodes) {
		const converted = {};
		for (const [id, node] of Object.entries(nodes)) converted[id] = convert_node(node);
		const tr = session.tr;
		if (typeof tr.build === 'function') tr.insert_nodes(ids.map((id) => tr.build(id, converted)));
		else tr.insert_nodes(ids.map((id) => converted[id]));
		session.apply(tr);
	}

	window.__svedit_bench_harness = {
		framework: 'Svelte',
		mode: 'production',
		async mount(doc) {
			const next = new Model(document_schema, doc, { config: document_config });
			${validate ? 'next.validate?.();' : ''}
			model = next;
			mount_key += 1;
			flushSync();
		},
		session: () => model,
		focus: () => svedit_ref?.focus_canvas(),
		async settle() {
			flushSync();
		},
		wrapper: () => wrapper,
		prepare_document,
		ops: { get, break_text_node, insert_nodes }
	};
</script>

<svelte:head>
	<title>Svedit bench harness</title>
</svelte:head>

<div class="bench-harness" bind:this={wrapper}>
	{#if model}
		{#key mount_key}
			<Svedit ${svedit_prop}={model} editable={true} bind:this={svedit_ref} path={[model.document_id]} />
		{/key}
	{/if}
</div>
${has_key_mapper ? '\n<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />\n' : ''}`;
}

export default {
	name: 'document-class',
	// A single package with the demo document module and a Document (later EditorState) class.
	// The demo's nanoid module tells it from document-inline-demo, which shares the rest.
	detect: (has) =>
		!has('packages') &&
		has('src/routes/nanoid.js') &&
		has('src/routes/create_demo_doc.js') &&
		(has('src/lib/Document.svelte.js') || has('src/lib/state/EditorState.svelte.js')) &&
		!has('src/lib/Session.svelte.js'),
	patch(dir, { has, read }) {
		// Expose the demo's schema and config
		const demo_path = 'src/routes/create_demo_doc.js';
		const demo = read(demo_path);
		if (!/^const document_schema\b/m.test(demo) || !/^const document_config\b/m.test(demo)) {
			throw new Error(`${demo_path}: document_schema or document_config not found`);
		}
		if (!/export\s*\{[^}]*document_schema/.test(demo)) {
			writeFileSync(
				join(dir, demo_path),
				`${demo}\nexport { document_schema, document_config };\n`
			);
		}
		const svedit_source = read('src/lib/Svedit.svelte');
		const props = /let\s*\{([\s\S]*?)\}\s*=\s*\$props\(\)/.exec(svedit_source)?.[1] ?? '';
		const options = {
			model_class: has('src/lib/state/EditorState.svelte.js') ? 'EditorState' : 'Document',
			svedit_prop: /\beditor_state\b/.test(props) ? 'editor_state' : 'doc',
			has_key_mapper: has('src/lib/KeyMapper.svelte.js'),
			array_format: /const serialized_doc = \[/.test(demo),
			tuple_text: !/\b(content|title|label):\s*\{\s*text:/.test(demo),
			validate: /doc\.validate\(\)/.test(demo)
		};
		mkdirSync(join(dir, ROUTE), { recursive: true });
		writeFileSync(join(dir, ROUTE, '+page.svelte'), harness_page(options));
		writeFileSync(
			join(dir, ROUTE, '+page.js'),
			'export const prerender = true;\nexport const ssr = false;\n'
		);
	},
	build(dir, { run }) {
		try {
			run('npm', ['ci', '--offline', '--no-audit', '--no-fund']);
		} catch {
			run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund']);
		}
		run('npx', ['vite', 'build']);
		// adapter-auto writes no static site: assemble the client assets and the prerendered page
		const site = join(dir, SITE);
		rmSync(site, { recursive: true, force: true });
		cpSync(join(dir, '.svelte-kit/output/client'), site, { recursive: true });
		cpSync(join(dir, '.svelte-kit/output/prerendered/pages'), site, { recursive: true });
	},
	output: () => SITE,
	pages: () => ({ Svelte: '/bench-harness' })
};
