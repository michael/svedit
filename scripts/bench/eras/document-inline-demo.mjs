/**
 * The first graph-model commits after the document-graph merge (#27),
 * 2025-07-08 to 2025-08-19: a single SvelteKit package at the repo root, npm
 * with package-lock.json, adapter-auto, a `Document` class in
 * src/lib/Document.svelte.js and no Session. The demo page
 * (src/routes/+page.svelte) builds the Document itself, first inline (schema,
 * config and raw doc in the instance script), from b1489942 on through
 * create_demo_doc.js, and composes the editor as page markup: `<Svedit {doc}>`
 * with NodeArrayProperty children until 2bb7d184, then `<Svedit {doc} path>`.
 *
 * The harness page is derived from the demo page of the commit itself: same
 * imports, same Document construction (schema and config are taken from the
 * Document the page builds), the page's own `<Svedit …>` element verbatim and
 * its styles; the toolbar, the debug JSON dump and the head scripts are left
 * out, as the current harness has the editor and nothing else.
 *
 * The serialized document of this era is an array with leaves first and the
 * root last, text is a tuple [text, annotations], a node_array a plain array
 * of ids, and ids had to be 23 letters until a41cf190; `prepare_document`
 * converts the suite's document into that shape using the live schema
 * (paragraph and heading, or `text` with a layout from c038f89; buttons only
 * where stories have them; list_style or layout).
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const ROUTE = 'src/routes/bench-harness';
const OUTPUT = 'bench-site';

/** The end of the tag that starts at `start`: the index of its closing `>`, braces respected. */
function tag_end(source, start) {
	let depth = 0;
	let quote = null;
	for (let i = start; i < source.length; i++) {
		const char = source[i];
		if (quote) {
			if (char === quote) quote = null;
		} else if (depth === 0 && (char === '"' || char === "'")) {
			quote = char;
		} else if (char === '{') depth += 1;
		else if (char === '}') depth -= 1;
		else if (char === '>' && depth === 0) return i;
	}
	throw new Error('Unterminated tag');
}

/** The harness code appended to the page's instance script. */
const HARNESS_SCRIPT = `
	// ===== Benchmark harness (added by scripts/bench/eras/document-inline-demo.mjs) =====
	const __bench_schema = __bench_initial.schema;
	const __bench_config = __bench_initial.config;
	const __bench_document_class = __bench_initial.constructor;
	let __bench_svedit = $state();
	let __bench_wrapper = $state();
	let __bench_key = $state(0);

	const __bench_digits = 'ABCDEFGHIJ';
	/** Ids were 23 letters (SVIDs) in this era: map any other id to one, deterministically. */
	function __bench_id(id) {
		if (/^[a-zA-Z]{23}$/.test(id)) return id;
		let out = '';
		for (const char of String(id)) {
			out += /[a-zA-Z]/.test(char) ? char : /[0-9]/.test(char) ? __bench_digits[Number(char)] : 'Z';
		}
		return (out + 'Q'.repeat(23)).slice(0, 23);
	}

	const __bench_layouts = {
		story: { 'image-left': 1, 'image-right': 2, stacked: 3 },
		list: { square: 1, disc: 2, 'decimal-leading-zero': 3, 'lower-latin': 4, 'upper-roman': 5 }
	};

	/** The era's type for a node of the suite's document, or null when the era has none. */
	function __bench_type(node) {
		if (node.type === 'heading_2') return __bench_schema.heading ? { type: 'heading' } : { type: 'text', layout: 3 };
		if (node.type === 'paragraph') return __bench_schema.paragraph ? { type: 'paragraph' } : { type: 'text', layout: 1 };
		return __bench_schema[node.type] ? { type: node.type } : null;
	}

	/** Converts a node and what it references, leaves first, into out; returns the new id or null. */
	function __bench_convert(node, nodes, out, seen) {
		if (!node) return null;
		if (seen.has(node.id)) return seen.get(node.id);
		const target = __bench_type(node);
		if (!target) {
			seen.set(node.id, null);
			return null;
		}
		const id = __bench_id(node.id);
		seen.set(node.id, id);
		const result = { id, type: target.type };
		for (const [key, property] of Object.entries(__bench_schema[target.type])) {
			let value = node[key];
			if (key === 'label' && value === undefined) value = node.content;
			if (key === 'list_style' && value === undefined) value = node.layout;
			if (key === 'layout' && target.layout !== undefined) value = target.layout;
			result[key] = __bench_value(node, target.type, key, property, value, nodes, out, seen);
		}
		out.push(result);
		return id;
	}

	function __bench_value(node, type, key, property, value, nodes, out, seen) {
		switch (property.type) {
			case 'annotated_string':
			case 'annotated_text':
				if (Array.isArray(value)) return value;
				return [value?.content ?? '', []];
			case 'node_array': {
				const ids = Array.isArray(value) ? value : (value?.nodes ?? []);
				return ids.map((child) => __bench_convert(nodes[child], nodes, out, seen)).filter(Boolean);
			}
			case 'node': {
				if (typeof value === 'string' && nodes[value]) return __bench_convert(nodes[value], nodes, out, seen);
				// A required reference the suite's document lacks (page.hero): an empty node, never rendered in the body
				const child_type = property.node_types?.[0];
				if (!child_type) return null;
				const blank = { id: node.id + '_' + key, type: child_type };
				return __bench_convert(blank, { ...nodes, [blank.id]: blank }, out, seen);
			}
			case 'integer':
				if (typeof value === 'number') return value;
				return __bench_layouts[type]?.[value] ?? 1;
			case 'string':
				return typeof value === 'string' ? value : '';
			case 'string_array':
			case 'integer_array':
				return Array.isArray(value) ? value : [];
			case 'datetime':
				return value ?? '1970-01-01T00:00:00.000Z';
			default:
				return value ?? null;
		}
	}

	function __bench_prepare_document(suite_doc) {
		const out = [];
		__bench_convert(suite_doc.nodes[suite_doc.document_id], suite_doc.nodes, out, new Map());
		return out;
	}

	__bench_on_mount(() => {
		window.__svedit_bench_harness = {
			framework: 'Svelte',
			mode: import.meta.env.DEV ? 'development' : 'production',
			prepare_document: __bench_prepare_document,
			async mount(serialized) {
				doc = new __bench_document_class(__bench_schema, serialized, { config: __bench_config });
				__bench_key += 1;
				__bench_flush_sync();
			},
			session: () => doc,
			focus: () => __bench_svedit?.focus_canvas(),
			async settle() {
				__bench_flush_sync();
			},
			wrapper: () => __bench_wrapper,
			ops: {
				// Node arrays are plain id arrays and text is [text, annotations] in this era
				get(session, path) {
					const value = session.get(path);
					if (!Array.isArray(value)) return value;
					if (value.length === 2 && typeof value[0] === 'string' && Array.isArray(value[1])) {
						return { content: value[0], annotations: value[1] };
					}
					return { nodes: value };
				},
				// Enter in a text selection, as Svedit.svelte's keydown handler does it
				break_text_node(session) {
					const tr = session.tr;
					__bench_break_text_node(tr);
					session.apply(tr);
				},
				// Paste: the era's transaction takes node objects, created unless they exist
				insert_nodes(session, ids, nodes) {
					const out = [];
					const seen = new Map();
					const top = ids.map((id) => __bench_convert(nodes[id], nodes, out, seen));
					const tr = session.tr;
					for (const node of out) if (!top.includes(node.id)) tr.create(node);
					tr.insert_nodes(out.filter((node) => top.includes(node.id)));
					session.apply(tr);
				}
			}
		};
		return () => {
			delete window.__svedit_bench_harness;
		};
	});
`;

/** Turns the demo page of a commit into the harness page. */
function harness_page(source) {
	const script_open = /<script(\s[^>]*)?>/.exec(source);
	if (!script_open) throw new Error('+page.svelte: no instance script');
	const script_start = script_open.index + script_open[0].length;
	const script_end = source.indexOf('</script>', script_start);
	let script = source.slice(script_start, script_end);
	const markup = source.slice(script_end + '</script>'.length);

	// Relative imports move one folder down
	script = script.replace(/from\s+(['"])\.\//g, 'from $1../');

	// The page's own Document becomes the template; each mount builds a fresh one
	const doc_line = /^([ \t]*)const doc = ([^;]+);/m;
	if (!doc_line.test(script)) throw new Error('+page.svelte: no `const doc = …;`');
	script = script.replace(doc_line, '$1const __bench_initial = $2;\n$1let doc = $state.raw(null);');
	script = `
	import { flushSync as __bench_flush_sync, onMount as __bench_on_mount } from 'svelte';
	import { break_text_node as __bench_break_text_node } from '$lib/commands.svelte.js';
${script}${HARNESS_SCRIPT}`;

	// The editor element exactly as the page composes it
	const svedit_start = markup.search(/<Svedit[\s>]/);
	if (svedit_start === -1) throw new Error('+page.svelte: no <Svedit> element');
	const open_end = tag_end(markup, svedit_start);
	let open_tag = markup.slice(svedit_start, open_end + 1);
	let rest = '';
	if (!open_tag.endsWith('/>')) {
		const close = markup.indexOf('</Svedit>', open_end);
		if (close === -1) throw new Error('+page.svelte: no </Svedit>');
		rest = markup.slice(open_end + 1, close + '</Svedit>'.length);
	}
	open_tag = open_tag.replace(/\s+bind:this=\{[^}]*\}/, '');
	open_tag = open_tag.replace(/^<Svedit/, '<Svedit bind:this={__bench_svedit}');
	const styles = markup.match(/<style[\s\S]*?<\/style>/g) ?? [];

	return `<script${script_open[1] ?? ''}>${script}</script>

<div class="demo-wrapper" bind:this={__bench_wrapper}>
	{#if doc}
		{#key __bench_key}
			${open_tag}${rest}
		{/key}
	{/if}
</div>

${styles.join('\n\n')}
`;
}

export default {
	name: 'document-inline-demo',
	detect: (has) =>
		has('src/lib/Document.svelte.js') &&
		has('src/routes/+page.svelte') &&
		!has('src/routes/nanoid.js') &&
		!has('src/lib/Session.svelte.js') &&
		!has('src/lib/EntrySession.svelte.js') &&
		!has('packages/demo-shared/src/perftest/suite.ts'),
	patch(dir, { read }) {
		mkdirSync(join(dir, ROUTE), { recursive: true });
		writeFileSync(join(dir, ROUTE, '+page.svelte'), harness_page(read('src/routes/+page.svelte')));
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
		run('node', ['node_modules/vite/bin/vite.js', 'build']);
		// adapter-auto writes no static site: assemble the client assets and the prerendered harness
		const site = join(dir, OUTPUT);
		rmSync(site, { recursive: true, force: true });
		cpSync(join(dir, '.svelte-kit/output/client'), site, { recursive: true });
		const pages = join(dir, '.svelte-kit/output/prerendered/pages');
		if (!existsSync(pages)) throw new Error('No prerendered pages in .svelte-kit/output');
		cpSync(pages, site, { recursive: true });
	},
	output: () => OUTPUT,
	pages: () => ({ Svelte: '/bench-harness' })
};
