/**
 * The Session era with the legacy document format (70d4a4f, 2025-11-25, up to
 * 1ffe36d, 2026-06-29): a single SvelteKit package at the repo root, JS, npm
 * with package-lock.json, adapter-auto. Text is `annotated_text` ({ text,
 * annotations }), node arrays are plain arrays of ids, layouts are integers,
 * and until f7e352a body text is one `text` type with a layout.
 *
 * The patch adds a prerendered route at /bench-harness that mounts Svedit the
 * way the demo does (the demo module's own factory, config, schema and key
 * mapper context) and bridges the format with `prepare_document` and the
 * `get` and `insert_nodes` ops.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROUTE = 'src/routes/bench-harness';
const SITE = '.bench-site';

/** The demo module: create_demo_doc.js before 2f83fdd, then create_demo_session.js. */
function demo_module(has) {
	if (has('src/routes/create_demo_session.js')) return 'create_demo_session.js';
	if (has('src/routes/create_demo_doc.js')) return 'create_demo_doc.js';
	return null;
}

/**
 * Turns the module's default factory (which builds the demo session from its
 * own document) into one that takes the document, so the harness constructs,
 * validates and fills defaults exactly as the demo does in that commit.
 */
function bench_exports(source, path) {
	const match = /export default function \w+\(\)\s*\{([\s\S]*?)\n\}/.exec(source);
	if (!match) throw new Error(`${path}: default session factory not found`);
	const body = match[1].replace(/(?<![.\w])(serialized_doc|doc)\b/g, '__bench_doc');
	if (!body.includes('__bench_doc'))
		throw new Error(`${path}: the factory's document variable was not found`);
	if (!/const document_schema\b/.test(source))
		throw new Error(`${path}: document_schema not found`);
	return `\n// Added by the benchmark harness\nexport function __bench_create(__bench_doc) {${body}\n}\nexport { document_schema as __bench_schema };\n`;
}

const HARNESS_JS = `export const prerender = true;
export const ssr = false;
`;

const harness_svelte = (module, node_array_objects) => `<script>
	import { flushSync, onMount, setContext } from 'svelte';
	import { Svedit, KeyMapper } from 'svedit';
	import { __bench_create, __bench_schema } from '../${module}';

	// Benchmark harness: the editor and nothing else, driven by scripts/bench/suite.js

	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	let session = $state.raw(null);
	let mount_key = $state(0);
	let editable = $state(true);
	let svedit_ref = $state();
	let wrapper;

	// The generated document speaks today's format; map it onto this schema
	const NODE_ARRAY_OBJECTS = ${node_array_objects};
	const LAYOUT_NAMES = {
		story: ['image-left', 'image-right', 'stacked'],
		list: ['square', 'disc', 'decimal-leading-zero', 'lower-latin', 'upper-roman']
	};

	function convert_value(value, definition, type, name) {
		switch (definition.type) {
			case 'annotated_text':
				if (value && typeof value === 'object') return { text: value.content ?? value.text ?? '', annotations: [] };
				return { text: '', annotations: [] };
			case 'node_array': {
				const ids = Array.isArray(value) ? [...value] : value?.nodes ? [...value.nodes] : [];
				return NODE_ARRAY_OBJECTS ? { nodes: ids, annotations: [] } : ids;
			}
			case 'node':
				return value ?? null;
			case 'integer':
			case 'number':
				if (typeof value === 'number') return value;
				if (typeof value === 'string') {
					const index = LAYOUT_NAMES[type]?.indexOf(value) ?? -1;
					if (index === -1) throw new Error('bench harness: no integer for ' + type + '.' + name + ' = ' + value);
					return index + 1;
				}
				return definition.default ?? 0;
			case 'string':
				return value ?? definition.default ?? '';
			case 'boolean':
				return value ?? definition.default ?? false;
			case 'string_array':
			case 'integer_array':
			case 'number_array':
				return value ?? definition.default ?? [];
			case 'datetime':
				return value ?? definition.default ?? '2026-01-01T00:00:00.000Z';
			default:
				return value ?? definition.default ?? null;
		}
	}

	function convert_node(node, schema) {
		let type = node.type;
		const implied = {};
		if (!schema[type]) {
			const heading = /^heading_(\\d)$/.exec(type);
			if ((type === 'paragraph' || heading) && schema.text) {
				// The single text type: layout 1 is a paragraph, 2 to 4 are headings 1 to 3
				implied.layout = heading ? Number(heading[1]) + 1 : 1;
				type = 'text';
			} else {
				throw new Error('bench harness: node type ' + type + ' has no counterpart in this schema');
			}
		}
		const result = { id: node.id, type };
		for (const [name, definition] of Object.entries(schema[type].properties)) {
			let value = name in implied ? implied[name] : node[name];
			// Buttons had a label before they had content
			if (value === undefined && name === 'label') value = node.content;
			result[name] = convert_value(value, definition, type, name);
		}
		return result;
	}

	function convert_nodes(nodes) {
		const converted = {};
		for (const [id, node] of Object.entries(nodes)) converted[id] = convert_node(node, __bench_schema);
		return converted;
	}

	onMount(() => {
		window.__svedit_bench_harness = {
			framework: 'Svelte',
			async mount(doc) {
				session = __bench_create(doc);
				mount_key += 1;
				flushSync();
			},
			session: () => session,
			focus: () => svedit_ref?.focus_canvas(),
			async settle() {
				flushSync();
			},
			wrapper: () => wrapper,
			prepare_document: (doc) => ({ document_id: doc.document_id, nodes: convert_nodes(doc.nodes) }),
			ops: {
				get(session, path) {
					const value = session.get(path);
					if (Array.isArray(value)) return { nodes: value };
					if (value && typeof value === 'object' && typeof value.text === 'string' && Array.isArray(value.annotations)) {
						return { content: value.text };
					}
					return value;
				},
				break_text_node(session) {
					// Same as the default op; a failure names the commit's own bug (e.g. the demo
					// inserters reading tr.doc.selection between e3f7de0 and 5fb5ae1)
					try {
						return session.commands.break_text_node.execute();
					} catch (error) {
						throw new Error('break_text_node fails in this commit: ' + error.message);
					}
				},
				insert_nodes(session, ids, nodes) {
					const converted = convert_nodes(nodes);
					const tr = session.tr;
					tr.insert_nodes(ids.map((id) => tr.build(id, converted)));
					session.apply(tr);
				}
			}
		};
	});
</script>

<svelte:head>
	<title>Svedit bench harness</title>
</svelte:head>

<div class="bench-harness" bind:this={wrapper}>
	{#if session}
		{#key mount_key}
			<Svedit bind:this={svedit_ref} {session} bind:editable path={[session.doc.document_id]} />
		{/key}
	{/if}
</div>

<svelte:window onkeydown={key_mapper.handle_keydown.bind(key_mapper)} />
`;

/** Installs from the npm cache where it can. */
function install(run) {
	const flags = ['--no-audit', '--no-fund'];
	try {
		run('npm', ['ci', '--offline', ...flags]);
	} catch {
		run('npm', ['ci', '--prefer-offline', ...flags]);
	}
}

export default {
	name: 'session-legacy-format',
	detect: (has) =>
		has('src/lib/Session.svelte.js') &&
		has('src/lib/AnnotatedTextProperty.svelte') &&
		demo_module(has) !== null &&
		!has('packages/demo-shared/src/perftest/suite.ts'),
	patch(dir, { has, read }) {
		const module = demo_module(has);
		const path = `src/routes/${module}`;
		writeFileSync(join(dir, path), read(path) + bench_exports(read(path), path));
		mkdirSync(join(dir, ROUTE), { recursive: true });
		writeFileSync(join(dir, ROUTE, '+page.js'), HARNESS_JS);
		// The annotated-node-array branch before its merge (f416381): node arrays are { nodes, annotations }
		const node_array_objects =
			has('src/lib/doc_utils.js') &&
			read('src/lib/doc_utils.js').includes('with nodes and annotations');
		writeFileSync(join(dir, ROUTE, '+page.svelte'), harness_svelte(module, node_array_objects));
	},
	build(dir, { run }) {
		install(run);
		run('npx', ['--no-install', 'vite', 'build']);
		// adapter-auto finds no platform and adapts nothing: assemble the static site by hand
		const site = join(dir, SITE);
		rmSync(site, { recursive: true, force: true });
		cpSync(join(dir, '.svelte-kit/output/client'), site, { recursive: true });
		const pages = join(dir, '.svelte-kit/output/prerendered/pages');
		if (existsSync(pages)) cpSync(pages, site, { recursive: true });
		if (!existsSync(join(site, 'bench-harness.html')))
			throw new Error('the harness page was not prerendered');
	},
	output: () => SITE,
	pages: () => ({ Svelte: '/bench-harness' })
};
