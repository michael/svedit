/**
 * Tries an era definition on one commit: builds it with that era (no cache)
 * and runs the suite once per framework on a small document.
 *
 *   node scripts/bench/try_era.mjs <era-module> <commit> [nodes]
 *
 * The module's default export is the era (see eras.mjs).
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { BROWSER_ARGS, build_commit, resolve_commit, run_page, serve, summarize } from './lib.mjs';

const [module_path, ref, nodes = '200'] = process.argv.slice(2);
const era = (await import(pathToFileURL(resolve(module_path)).href)).default;
const sha = resolve_commit(ref);
const build = build_commit(sha, { era, cache: false });
const server = await serve(build.dir, build.fallback);
const browser = await chromium.launch({ args: BROWSER_ARGS });
try {
	for (const [framework, page] of Object.entries(build.pages)) {
		const result = await run_page(browser, `${server.url}${page}`, { nodes: Number(nodes) });
		const summary = summarize([{ framework, nodes: Number(nodes), result }]);
		console.log(
			`${framework}: ${summary.map((entry) => `${entry.metric}=${entry.value}`).join(' ')}`
		);
		console.log(`${framework} warnings: ${JSON.stringify(result.warnings)}`);
	}
} finally {
	await browser.close();
	await server.close();
}
