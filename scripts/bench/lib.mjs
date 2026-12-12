/**
 * Shared parts of the benchmark tools (see README.md in this folder): builds
 * of any commit, a static server, the browser runs and the statistics.
 */
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	statSync,
	writeFileSync
} from 'node:fs';
import { createServer } from 'node:http';
import { cpus, release, totalmem, type as os_type } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ERAS } from './eras.mjs';

export const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))));
export const BENCH_DIR = join(ROOT, '.bench');
export const HISTORY_DIR = join(ROOT, 'bench', 'history');
export const SUITE_PATH = join(ROOT, 'scripts', 'bench', 'suite.js');

// ===== Shell helpers =====

export function git(args, options = {}) {
	const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8', ...options });
	if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr.trim()}`);
	return result.stdout.trim();
}

/** Runs a command, streaming its output into a log file; throws on failure. */
export function run_logged(command, args, { cwd, log, env }) {
	const result = spawnSync(command, args, {
		cwd,
		encoding: 'utf8',
		env: { ...process.env, ...env },
		maxBuffer: 256 * 1024 * 1024
	});
	writeFileSync(log, `$ ${command} ${args.join(' ')}\n${result.stdout}\n${result.stderr}\n`, {
		flag: 'a'
	});
	if (result.status !== 0)
		throw new Error(`${command} ${args.join(' ')} failed in ${cwd}, see ${log}`);
}

// ===== The machine =====

/** What the numbers were measured on. The id names a history file, so it holds no personal data. */
export function machine_info(browser_version) {
	const cpu = cpus()[0]?.model ?? 'unknown cpu';
	const memory_gb = Math.round(totalmem() / 1024 ** 3);
	const id = `${cpu}-${memory_gb}gb`
		.toLowerCase()
		.replace(/\(r\)|\(tm\)|cpu|@.*?ghz/g, '')
		.replace(/[^a-z0-9]+/g, '-')
		.replace(/^-|-$/g, '');
	return {
		id,
		cpu,
		cores: cpus().length,
		memory_gb,
		os: `${os_type()} ${release()}`,
		node: process.version,
		browser: browser_version
	};
}

// ===== Commits and builds =====

/** Resolves a ref to a full commit id. */
export function resolve_commit(ref) {
	return git(['rev-parse', '--verify', `${ref}^{commit}`]);
}

export function commit_meta(sha) {
	const [date, subject] = git(['log', '-1', '--format=%cI%x00%s', sha]).split('\0');
	return { commit: sha, commit_date: date, subject };
}

/** The era of a source tree: how to build it and where its harness pages are. */
function era_of(tree_has) {
	const era = ERAS.find((candidate) => candidate.detect(tree_has));
	if (!era) throw new Error('No benchmark era matches this tree (see scripts/bench/eras.mjs)');
	return era;
}

/** Whether a commit's tree has a file or folder, read from git without a checkout. */
function tree_has(sha) {
	const paths = new Set();
	for (const file of git(['ls-tree', '-r', '--name-only', sha], {
		maxBuffer: 256 * 1024 * 1024
	}).split('\n')) {
		const parts = file.split('/');
		for (let i = 1; i <= parts.length; i++) paths.add(parts.slice(0, i).join('/'));
	}
	return (path) => paths.has(path.replace(/\/$/, ''));
}

/** The era module that builds a commit, and the fingerprint of its code. */
export function era_for(sha) {
	const era = era_of(tree_has(sha));
	return { era, hash: era_hash(era) };
}

/** A fingerprint of an era's code, so a fixed era module rebuilds the commits it built. */
function era_hash(era) {
	return createHash('sha1')
		.update(era.source ? readFileSync(era.source, 'utf8') : era.name)
		.digest('hex')
		.slice(0, 12);
}

/**
 * A production build of a commit, cached in .bench/builds/<sha> per era
 * version. Returns `{ dir, pages, era, fallback }`: the directory to serve and
 * the harness page per framework. A commit that failed to build with the
 * same era version throws again without rebuilding, unless `retry`.
 */
export function build_commit(
	sha,
	{ log_dir, quiet = false, era: forced_era, cache = true, retry = false } = {}
) {
	const build_dir = join(BENCH_DIR, 'builds', sha);
	const meta_path = join(build_dir, 'bench.json');
	const failed_path = join(build_dir, 'failed.json');
	const { era, hash } = forced_era ? { era: forced_era, hash: era_hash(forced_era) } : era_for(sha);
	if (cache && existsSync(meta_path)) {
		const meta = JSON.parse(readFileSync(meta_path, 'utf8'));
		if (meta.era === era.name && meta.era_hash === hash)
			return { dir: join(build_dir, 'site'), ...meta };
	}
	if (cache && !retry && existsSync(failed_path)) {
		const failed = JSON.parse(readFileSync(failed_path, 'utf8'));
		if (failed.era_hash === hash) throw new Error(`failed before with this era: ${failed.error}`);
	}

	mkdirSync(join(BENCH_DIR, 'logs'), { recursive: true });
	const log = join(log_dir ?? join(BENCH_DIR, 'logs'), `build-${sha.slice(0, 10)}.log`);
	writeFileSync(log, '');
	const worktree = join(BENCH_DIR, 'worktrees', sha);
	if (existsSync(worktree)) remove_worktree(worktree);
	// A worktree whose folder was deleted by hand is still registered until pruned
	git(['worktree', 'prune']);
	git(['worktree', 'add', '--detach', '--force', worktree, sha]);
	try {
		const has = (path) => existsSync(join(worktree, path));
		if (!quiet) console.log(`Building ${sha.slice(0, 10)} (${era.name})…`);
		era.patch?.(worktree, { has, read: (path) => readFileSync(join(worktree, path), 'utf8') });
		era.build(worktree, {
			log,
			run: (command, args, options = {}) =>
				run_logged(command, args, { cwd: worktree, log, ...options })
		});
		const output = join(worktree, era.output(has));
		rmSync(build_dir, { recursive: true, force: true });
		mkdirSync(build_dir, { recursive: true });
		cpSync(output, join(build_dir, 'site'), { recursive: true });
		const meta = {
			era: era.name,
			era_hash: hash,
			pages: era.pages(has),
			fallback: era.fallback ?? null
		};
		writeFileSync(meta_path, JSON.stringify(meta, null, 2));
		return { dir: join(build_dir, 'site'), ...meta };
	} catch (error) {
		mkdirSync(build_dir, { recursive: true });
		writeFileSync(
			failed_path,
			JSON.stringify({ era: era.name, era_hash: hash, error: error.message.split('\n')[0] })
		);
		throw error;
	} finally {
		remove_worktree(worktree);
	}
}

function remove_worktree(worktree) {
	try {
		git(['worktree', 'remove', '--force', worktree]);
	} catch {
		rmSync(worktree, { recursive: true, force: true });
		git(['worktree', 'prune']);
	}
}

/** Builds the working tree as it is (uncommitted changes included). */
export function build_working_tree({ quiet = false } = {}) {
	const has = (path) => existsSync(join(ROOT, path));
	const era = era_of(has);
	if (!quiet) console.log('Building the working tree…');
	mkdirSync(join(BENCH_DIR, 'logs'), { recursive: true });
	const log = join(BENCH_DIR, 'logs', 'build-working-tree.log');
	writeFileSync(log, '');
	era.build(ROOT, {
		log,
		run: (command, args, options = {}) => run_logged(command, args, { cwd: ROOT, log, ...options }),
		working_tree: true
	});
	const build_dir = join(BENCH_DIR, 'builds', 'working-tree');
	rmSync(build_dir, { recursive: true, force: true });
	mkdirSync(build_dir, { recursive: true });
	cpSync(join(ROOT, era.output(has)), join(build_dir, 'site'), { recursive: true });
	return {
		dir: join(build_dir, 'site'),
		era: era.name,
		era_hash: era_hash(era),
		pages: era.pages(has),
		fallback: era.fallback ?? null
	};
}

// ===== Static server =====

const TYPES = {
	'.html': 'text/html; charset=utf-8',
	'.js': 'text/javascript; charset=utf-8',
	'.mjs': 'text/javascript; charset=utf-8',
	'.css': 'text/css; charset=utf-8',
	'.json': 'application/json',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.jpg': 'image/jpeg',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
	'.woff': 'font/woff',
	'.ico': 'image/x-icon',
	'.txt': 'text/plain; charset=utf-8'
};

/**
 * Serves a build directory: a file, then `path.html`, then `path/index.html`,
 * then the build's single-page fallback: a file, or a map from path prefixes
 * to files (the longest matching prefix wins). Resolves to `{ url, close }`.
 */
export function serve(dir, fallback) {
	const fallback_for = (pathname) => {
		if (!fallback) return null;
		if (typeof fallback === 'string') return fallback;
		const prefix = Object.keys(fallback)
			.filter((candidate) => pathname.startsWith(candidate))
			.sort((a, b) => b.length - a.length)[0];
		return prefix === undefined ? null : fallback[prefix];
	};
	const resolve_file = (pathname) => {
		const clean = normalize(decodeURIComponent(pathname)).replace(/^(\.\.[/\\])+/, '');
		const candidates = [clean, `${clean}.html`, join(clean, 'index.html')];
		for (const candidate of candidates) {
			const file = join(dir, candidate);
			if (file.startsWith(dir) && existsSync(file) && statSync(file).isFile()) return file;
		}
		const page = fallback_for(pathname);
		if (page && existsSync(join(dir, page))) return join(dir, page);
		return null;
	};
	const server = createServer((request, response) => {
		const file = resolve_file(new URL(request.url, 'http://localhost').pathname);
		if (!file) {
			response.writeHead(404).end('not found');
			return;
		}
		response.writeHead(200, {
			'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
			'cache-control': 'no-store',
			// Cross-origin isolation: performance.now() then resolves to 5 µs instead of 100 µs
			'cross-origin-opener-policy': 'same-origin',
			'cross-origin-embedder-policy': 'credentialless'
		});
		response.end(readFileSync(file));
	});
	return new Promise((resolve) => {
		server.listen(0, '127.0.0.1', () => {
			resolve({
				url: `http://127.0.0.1:${server.address().port}`,
				close: () => new Promise((done) => server.close(done))
			});
		});
	});
}

// ===== One measured page =====

/**
 * Loads a harness page in a fresh browser context, injects the suite and
 * runs it once. Returns the suite's result plus the page's script and style
 * weight.
 */
export async function run_page(browser, url, options) {
	const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
	const page = await context.newPage();
	const errors = [];
	page.on('pageerror', (error) => errors.push(error.message));
	try {
		await page.goto(url, { waitUntil: 'load' });
		await page.waitForFunction(() => window.__svedit_bench_harness, null, { timeout: 60_000 });
		await page.addScriptTag({ path: SUITE_PATH });
		// A page that takes longer than this (an old commit with a pathological case) counts as failed
		let timer;
		const result = await Promise.race([
			page.evaluate((run_options) => window.__svedit_bench.run(run_options), options),
			new Promise((_, reject) => {
				timer = setTimeout(
					() => reject(new Error('the suite took longer than 5 minutes')),
					5 * 60_000
				);
			})
		]).finally(() => clearTimeout(timer));
		const weight = await page.evaluate(() => {
			const sizes = { js_kb: 0, css_kb: 0 };
			for (const entry of performance.getEntriesByType('resource')) {
				const name = entry.name.split('?')[0];
				if (name.endsWith('.js') || name.endsWith('.mjs'))
					sizes.js_kb += entry.decodedBodySize / 1024;
				else if (name.endsWith('.css')) sizes.css_kb += entry.decodedBodySize / 1024;
			}
			return { js_kb: Math.round(sizes.js_kb), css_kb: Math.round(sizes.css_kb) };
		});
		Object.assign(result.counts, weight);
		if (errors.length) result.warnings.push(...errors.map((message) => `page error: ${message}`));
		return result;
	} finally {
		await context.close();
	}
}

export const BROWSER_ARGS = ['--enable-precise-memory-info', '--js-flags=--expose-gc'];

// ===== Statistics =====

export function median(values) {
	const sorted = [...values].sort((a, b) => a - b);
	const middle = sorted.length >> 1;
	return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function quantile(values, q) {
	const sorted = [...values].sort((a, b) => a - b);
	const index = (sorted.length - 1) * q;
	const low = Math.floor(index);
	const high = Math.ceil(index);
	return sorted[low] + (sorted[high] - sorted[low]) * (index - low);
}

export const round = (value, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/**
 * Summarises the page runs of one build: per framework, size and metric,
 * the median over runs of each run's median (time) or value (count).
 */
export function summarize(runs) {
	const groups = new Map();
	for (const run of runs) {
		const add = (metric, kind, value, unit) => {
			const key = `${run.framework}\0${run.nodes}\0${metric}`;
			if (!groups.has(key))
				groups.set(key, {
					framework: run.framework,
					nodes: run.nodes,
					metric,
					kind,
					unit,
					values: []
				});
			groups.get(key).values.push(value);
		};
		for (const [metric, samples] of Object.entries(run.result.samples)) {
			if (samples.length)
				add(metric, 'time', metric === 'scroll' ? quantile(samples, 0.9) : median(samples), 'ms');
		}
		for (const [metric, value] of Object.entries(run.result.counts))
			add(metric, 'count', value, COUNT_UNITS[metric] ?? '');
	}
	return [...groups.values()].map((group) => ({
		framework: group.framework,
		nodes: group.nodes,
		metric: group.metric,
		kind: group.kind,
		unit: group.unit,
		value: round(median(group.values), 3),
		min: round(Math.min(...group.values), 3),
		max: round(Math.max(...group.values), 3),
		runs: group.values.length
	}));
}

const COUNT_UNITS = { heap_mb: 'MB', js_kb: 'KB', css_kb: 'KB' };

// ===== A measured comparison =====

export function suite_version() {
	return Number(/SUITE_VERSION = (\d+)/.exec(readFileSync(SUITE_PATH, 'utf8'))[1]);
}

/**
 * Measures a target build against a reference build (or alone when
 * `reference` is null), interleaved per framework and size: reference,
 * target, target, reference, repeated `cycles` times. Returns the summary
 * results with ratios and verdicts, and the warnings.
 */
export async function measure({
	browser,
	target,
	reference,
	frameworks,
	sizes,
	cycles,
	benches,
	progress
}) {
	const servers = { target: await serve(target.dir, target.fallback) };
	if (reference) servers.reference = await serve(reference.dir, reference.fallback);
	const runs = { target: [], reference: [] };
	const warnings = [];
	const order = reference ? ['reference', 'target', 'target', 'reference'] : ['target'];
	const total = sizes.length * frameworks.length * cycles * order.length;
	let done = 0;
	try {
		for (const nodes of sizes) {
			for (const framework of frameworks) {
				for (let cycle = 0; cycle < cycles; cycle++) {
					for (const side of order) {
						const build = side === 'target' ? target : reference;
						done += 1;
						progress?.(`[${done}/${total}] ${framework} ${nodes} ${side}`);
						try {
							const result = await run_page(
								browser,
								`${servers[side].url}${build.pages[framework]}`,
								{
									nodes,
									benches
								}
							);
							runs[side].push({ framework, nodes, result });
							for (const warning of result.warnings)
								warnings.push(`${side} ${framework} ${nodes}: ${warning}`);
						} catch (error) {
							warnings.push(
								`${side} ${framework} ${nodes}: failed: ${error.message.split('\n')[0]}`
							);
						}
					}
				}
			}
		}
	} finally {
		for (const server of Object.values(servers)) await server.close();
	}
	const target_summary = summarize(runs.target);
	const key = (entry) => `${entry.framework}\0${entry.nodes}\0${entry.metric}`;
	const reference_by_key = new Map(summarize(runs.reference).map((entry) => [key(entry), entry]));
	const results = target_summary.map((entry) => {
		const ref = reference_by_key.get(key(entry));
		if (!ref) return entry;
		return {
			...entry,
			reference: { value: ref.value, min: ref.min, max: ref.max },
			ratio: ref.value ? round(entry.value / ref.value, 3) : entry.value ? null : 1,
			verdict: verdict(entry, ref)
		};
	});
	return { results, warnings, runs };
}

/**
 * Whether a difference stands out of the noise. Timings: more than 10% apart
 * and the ranges of the runs don't overlap. Counts are exact, so any change
 * shows, except the heap, which moves a little by itself.
 */
export function verdict(entry, ref) {
	if (!ref) return '';
	// A count that should stay at zero (shared anchor names) flags any rise from zero
	if (!ref.value) return entry.kind === 'count' && entry.value > 0 ? 'more' : '';
	const ratio = entry.value / ref.value;
	if (entry.kind === 'count') {
		const threshold = entry.metric === 'heap_mb' ? 0.05 : 0;
		if (Math.abs(ratio - 1) <= threshold) return '';
		return ratio > 1 ? 'more' : 'fewer';
	}
	if (ratio > 1.1 && entry.min > ref.max) return 'slower';
	if (ratio < 0.9 && entry.max < ref.min) return 'faster';
	return '';
}

/** Appends a record to this machine's history file; returns the file. */
export function append_history(record) {
	mkdirSync(HISTORY_DIR, { recursive: true });
	const file = join(HISTORY_DIR, `${record.machine.id}.jsonl`);
	writeFileSync(file, `${JSON.stringify(record)}\n`, { flag: 'a' });
	return file;
}

/** The records in this machine's history file. */
export function read_history(machine_id) {
	const file = join(HISTORY_DIR, `${machine_id}.jsonl`);
	if (!existsSync(file)) return [];
	return readFileSync(file, 'utf8')
		.split('\n')
		.flatMap((line) => {
			// A line left broken by a merge is skipped, not fatal
			try {
				return line.trim() ? [JSON.parse(line)] : [];
			} catch {
				return [];
			}
		});
}

/** The result table printed by the tools. */
export function format_table(record) {
	const format = (value, unit) =>
		value === undefined
			? ''
			: `${value >= 100 ? Math.round(value) : round(value, value >= 10 ? 1 : 2)}${unit ? ` ${unit}` : ''}`;
	const has_reference = !!record.reference;
	const lines = [];
	for (const nodes of record.config.sizes) {
		for (const framework of record.config.frameworks) {
			const rows = record.results.filter(
				(entry) => entry.framework === framework && entry.nodes === nodes
			);
			if (!rows.length) continue;
			lines.push(`${framework}, ${nodes} blocks`);
			lines.push(
				`  ${'metric'.padEnd(20)}${has_reference ? 'reference'.padStart(12) : ''}${'target'.padStart(12)}${has_reference ? 'ratio'.padStart(8) : ''}`
			);
			for (const entry of rows) {
				lines.push(
					`  ${entry.metric.padEnd(20)}${has_reference ? format(entry.reference?.value, entry.unit).padStart(12) : ''}${format(entry.value, entry.unit).padStart(12)}${has_reference && entry.ratio ? `${entry.ratio.toFixed(2)}×`.padStart(8) : ''}${entry.verdict ? `  ${entry.verdict}` : ''}`
				);
			}
			lines.push('');
		}
	}
	if (record.warnings.length) lines.push(`Warnings:\n  ${record.warnings.join('\n  ')}\n`);
	return lines.join('\n');
}
