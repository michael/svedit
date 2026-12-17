/**
 * How to build and measure each era of the repository. The suite (suite.js)
 * never changes per era; an era brings what it needs: a build command, the
 * harness page per framework, and, for old commits, a patch that adds a
 * harness exposing `window.__svedit_bench_harness` (see suite.js).
 *
 * The first era whose `detect` matches a tree is used, so newer eras come first.
 *
 * Each era: { name, detect(has), patch?(dir, { has, read }), build(dir, { run }),
 * output(has), pages(has), fallback? }. `has(path)` tells whether the tree has
 * a file; `run(command, args)` runs a command in the tree, logged.
 */
import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Installs the workspace's dependencies, from the local store where it can. */
function install(run) {
	try {
		run('pnpm', ['install', '--frozen-lockfile', '--offline'], { env: { CI: '1' } });
	} catch {
		run('pnpm', ['install', '--frozen-lockfile', '--prefer-offline'], { env: { CI: '1' } });
	}
}

/** The workspace with Svelte, React and Vue packages and the shared perftest harnesses. */
const packages_era = {
	name: 'packages',
	source: fileURLToPath(import.meta.url),
	detect: (has) => has('packages/demo-shared/src/perftest/suite.ts'),
	patch(dir, { read }) {
		// Commits before the harness was exposed: expose it where it's installed
		const path = 'packages/demo-shared/src/perftest/suite.ts';
		const source = read(path);
		if (source.includes('__svedit_bench_harness')) return;
		const marker = 'export function install_harness(harness: PerfHarness): () => void {';
		if (!source.includes(marker)) throw new Error(`${path}: install_harness not found`);
		writeFileSync(
			join(dir, path),
			source.replace(marker, `${marker}\n\t(window as any).__svedit_bench_harness = harness;`)
		);
	},
	build(dir, { run, working_tree }) {
		if (!working_tree) install(run);
		run('node', ['scripts/build_site.mjs']);
	},
	output: () => 'site',
	// The rewrites of vercel.json: each binding's demo is a single-page app
	fallback: { '/react/': 'react/index.html', '/vue/': 'vue/index.html' },
	pages: (has) => ({
		Svelte: '/perftest/harness',
		...(has('packages/react/src/routes/perftest') ? { React: '/react/perftest/harness' } : {}),
		...(has('packages/vue/src/routes/perftest') ? { Vue: '/vue/perftest/harness' } : {})
	})
};

// Older eras, one module each in ./eras (their detect rules don't overlap)
const era_dir = new URL('./eras/', import.meta.url);
let older = [];
try {
	older = readdirSync(era_dir).filter((file) => file.endsWith('.mjs'));
} catch {
	// No older eras
}
const older_eras = await Promise.all(
	older.sort().map(async (file) => {
		const url = new URL(file, era_dir);
		return { ...(await import(url.href)).default, source: fileURLToPath(url) };
	})
);

export const ERAS = [packages_era, ...older_eras];

export { install };
