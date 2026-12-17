/**
 * The single-package era with the marks/annotations document format (#316,
 * f416381, 2026-07-06) up to the move into a pnpm workspace (c47dc8a,
 * 2026-12-09). The library lives in src/lib (aliased as 'svedit'), the demo in
 * src/routes, and there is only a Svelte binding.
 *
 * The patch adds a harness route at src/routes/perftest/harness that mounts
 * the editor the way the packages-era Svelte harness does. Variants inside the
 * era: where schema and config come from (create_demo_session.js before the TS
 * conversion, demo_schema.ts + demo_config.ts after), integer layouts before
 * a204359 (bridged by prepare_document), npm before d24933c and pnpm after,
 * and adapter-auto before 14e2bb2 (output assembled from .svelte-kit) versus
 * adapter-static after (output in build/).
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const HARNESS_DIR = 'src/routes/perftest/harness';
const ASSEMBLED = '.bench-site';

function harness_page({ schema_import, config_import, config_name, integer_layouts }) {
	const prepare = integer_layouts
		? `
			// Integer layouts in this schema: map the string layouts as the
			// perftest page of this era generated them, then fill schema defaults
			prepare_document(doc) {
				const story_layouts = ['image-left', 'image-right', 'stacked'];
				const nodes = {};
				for (const [id, node] of Object.entries(doc.nodes)) {
					const copy = { ...node };
					if (copy.type === 'story') copy.layout = story_layouts.indexOf(copy.layout) + 1;
					else if (copy.type === 'list') copy.layout = 3;
					nodes[id] = copy;
				}
				return fill_document_defaults({ ...doc, nodes }, document_schema);
			},`
		: '';
	return `<script>
	import { flushSync, onMount, setContext } from 'svelte';
	import { Svedit, Session, KeyMapper${integer_layouts ? ', fill_document_defaults' : ''} } from 'svedit';
	import { document_schema } from '${schema_import}';
	import { ${config_name} } from '${config_import}';

	// Benchmark harness: the editor and nothing else, driven by the suite
	// through window.__svedit_bench_harness (added for the benchmark history)

	const key_mapper = new KeyMapper();
	setContext('key_mapper', key_mapper);

	let session = $state.raw(null);
	let mount_key = $state(0);
	let editable = $state(true);
	let svedit_ref = $state();
	let wrapper;

	onMount(() => {
		window.__svedit_bench_harness = {
			framework: 'Svelte',
			async mount(doc) {
				session = new Session(document_schema, doc, ${config_name});
				mount_key += 1;
				flushSync();
			},
			session: () => session,
			focus: () => svedit_ref?.focus_canvas(),
			async settle() {
				flushSync();
			},
			wrapper: () => wrapper,${prepare}
		};
		return () => {
			delete window.__svedit_bench_harness;
		};
	});
</script>

<svelte:head>
	<title>Svedit bench harness (Svelte)</title>
</svelte:head>

<div class="perf-harness" bind:this={wrapper}>
	{#if session}
		{#key mount_key}
			<Svedit bind:this={svedit_ref} {session} bind:editable path={[session.doc.document_id]} />
		{/key}
	{/if}
</div>

<svelte:window onkeydown={(event) => key_mapper.handle_keydown(event)} />

<style>
	.perf-harness {
		margin: 0 auto;
	}
</style>
`;
}

export default {
	name: 'session-marks',
	detect: (has) =>
		!has('packages') &&
		has('src/lib/Svedit.svelte') &&
		has('src/lib/TextProperty.svelte') &&
		has('src/routes/styles/annotations.css'),
	patch(dir, { has, read }) {
		let options;
		if (has('src/routes/demo_schema.ts')) {
			const schema = read('src/routes/demo_schema.ts');
			options = {
				schema_import: '../../demo_schema.js',
				config_import: '../../demo_config.js',
				config_name: 'app_config',
				integer_layouts: /layout:\s*\{\s*type:\s*'integer'/.test(schema)
			};
		} else if (has('src/routes/create_demo_session.js')) {
			const source = read('src/routes/create_demo_session.js');
			options = {
				schema_import: '../../create_demo_session.js',
				config_import: '../../create_demo_session.js',
				config_name: 'session_config',
				integer_layouts: /layout:\s*\{\s*type:\s*'integer'/.test(source)
			};
		} else {
			throw new Error('session-marks: no demo schema module found');
		}
		mkdirSync(join(dir, HARNESS_DIR), { recursive: true });
		writeFileSync(join(dir, HARNESS_DIR, '+page.svelte'), harness_page(options));
		writeFileSync(
			join(dir, HARNESS_DIR, '+page.js'),
			'export const prerender = true;\nexport const ssr = false;\n'
		);
	},
	build(dir, { run }) {
		if (existsSync(join(dir, 'package-lock.json'))) {
			try {
				run('npm', ['ci', '--offline', '--no-audit', '--no-fund']);
			} catch {
				run('npm', ['ci', '--prefer-offline', '--no-audit', '--no-fund']);
			}
		} else {
			const env = { CI: '1' };
			// Without a workspace file of its own (before 2776c0d's era), pnpm would
			// climb to the enclosing checkout's workspace, whose packageManager differs
			const scope = existsSync(join(dir, 'pnpm-workspace.yaml')) ? [] : ['--ignore-workspace'];
			try {
				run('pnpm', ['install', '--frozen-lockfile', '--offline', ...scope], { env });
			} catch {
				run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline', ...scope], { env });
			}
		}
		run('node', ['node_modules/vite/bin/vite.js', 'build'], { env: { CI: '1' } });
		// adapter-auto writes no static site: assemble the client assets and prerendered pages
		if (!existsSync(join(dir, 'build', 'perftest', 'harness.html'))) {
			const site = join(dir, ASSEMBLED);
			rmSync(site, { recursive: true, force: true });
			cpSync(join(dir, '.svelte-kit/output/client'), site, { recursive: true });
			cpSync(join(dir, '.svelte-kit/output/prerendered/pages'), site, { recursive: true });
		}
	},
	output: (has) => (has(ASSEMBLED) ? ASSEMBLED : 'build'),
	pages: () => ({ Svelte: '/perftest/harness' })
};
