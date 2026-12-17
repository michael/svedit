/**
 * Measures past commits and adds them to the history, so its charts start
 * before the first recorded run (see bench/README.md).
 *
 *   pnpm bench:backfill                       every 10th commit of main's first-parent history,
 *                                             and every 5th of the current branch since main
 *   pnpm bench:backfill --commits a,b,c       exactly these commits
 *   pnpm bench:backfill --every 5 --since 2026-03-01
 *
 * Each commit is measured interleaved with one fixed anchor build, so the
 * ratios stay comparable: --anchor, else the anchor of the earlier backfill
 * records on this machine, else main's tip. A commit already measured in
 * full against that anchor, with the same suite version, sizes and era
 * module, is skipped, so a stopped backfill resumes where it was. A commit no
 * era can build is logged and skipped (see scripts/bench/eras.mjs).
 *
 * Options: --sizes (default 2000), --cycles (default 1), --frameworks,
 * --benches, --branch <ref> (default HEAD), --branch-every (default 5),
 * --dry-run (list the commits only), --retry-failed (build again the commits
 * that failed to build, and measure again those with a failed benchmark).
 */
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import {
	BENCH_DIR,
	BROWSER_ARGS,
	append_history,
	build_commit,
	commit_meta,
	era_for,
	git,
	machine_info,
	measure,
	read_history,
	resolve_commit,
	suite_version
} from './lib.mjs';

const args = process.argv.slice(2);
const option = (name, fallback) => {
	const index = args.indexOf(`--${name}`);
	return index === -1 ? fallback : args[index + 1];
};
const list = (value) =>
	value
		? String(value)
				.split(',')
				.map((item) => item.trim())
				.filter(Boolean)
		: undefined;

const sizes = (list(option('sizes')) ?? ['2000']).map(Number);
const cycles = Number(option('cycles', 1));
const frameworks_wanted = list(option('frameworks'));
const benches = list(option('benches'));
const every = Number(option('every', 10));
const branch_every = Number(option('branch-every', 5));
const since = option('since');
function main_ref() {
	for (const ref of ['origin/main', 'main']) {
		try {
			resolve_commit(ref);
			return ref;
		} catch {
			// try the next
		}
	}
	throw new Error('No main branch found; pass --commits and --anchor');
}
const branch_ref = option('branch', 'HEAD');
const version = suite_version();

// The anchor: the one an earlier backfill on this machine used, so a resumed
// backfill keeps its ratios comparable, else main's tip
const earlier = read_history(machine_info().id).filter(
	(record) => record.kind === 'backfill' && record.suite_version === version
);
const anchor_counts = new Map();
for (const record of earlier)
	anchor_counts.set(record.reference.commit, (anchor_counts.get(record.reference.commit) ?? 0) + 1);
const earlier_anchor = [...anchor_counts].sort((a, b) => b[1] - a[1])[0]?.[0];
const anchor = option('anchor')
	? resolve_commit(option('anchor'))
	: (earlier_anchor ?? resolve_commit(main_ref()));
if (earlier_anchor && anchor !== earlier_anchor) {
	console.log(
		`Note: earlier backfill records used the anchor ${earlier_anchor.slice(0, 10)}; ratios against different anchors don't compare.`
	);
}

// ===== The commits =====

function sample(commits, step) {
	// Oldest first; always include the newest
	const picked = commits.filter((_, index) => index % step === 0);
	if (commits.length && picked.at(-1) !== commits.at(-1)) picked.push(commits.at(-1));
	return picked;
}

let commits;
if (option('commits')) {
	commits = list(option('commits')).map(resolve_commit);
} else {
	const since_args = since ? [`--since=${since}`] : [];
	const main = main_ref();
	const main_commits = git([
		'log',
		'--first-parent',
		'--format=%H',
		'--reverse',
		...since_args,
		main
	])
		.split('\n')
		.filter(Boolean);
	const base = git(['merge-base', main, branch_ref]);
	const branch_commits = git([
		'log',
		'--first-parent',
		'--format=%H',
		'--reverse',
		`${base}..${branch_ref}`
	])
		.split('\n')
		.filter(Boolean);
	commits = [...sample(main_commits, every), ...sample(branch_commits, branch_every)];
}

const log_dir = join(BENCH_DIR, 'logs');
mkdirSync(log_dir, { recursive: true });
const log_file = join(log_dir, 'backfill.log');
const log = (text) => {
	appendFileSync(log_file, `${new Date().toISOString()} ${text}\n`);
	console.log(text);
};

if (args.includes('--dry-run')) {
	for (const sha of commits) {
		const meta = commit_meta(sha);
		console.log(`${sha.slice(0, 10)} ${meta.commit_date.slice(0, 10)} ${meta.subject}`);
	}
	console.log(`${commits.length} commits`);
	process.exit(0);
}

// ===== Measuring =====

const browser = await chromium.launch({ args: BROWSER_ARGS });
const machine = machine_info(browser.version());
// Done: measured against this anchor at these sizes, in full (every
// benchmark and binding), without a failed benchmark
const retry_failed = args.includes('--retry-failed');
// A changed era module rebuilds the anchor differently, so its records no longer count
const anchor_hash = era_for(anchor).hash;
const done = new Set(
	earlier
		.filter(
			(record) =>
				record.reference.commit === anchor &&
				record.reference.era_hash === anchor_hash &&
				sizes.every((size) => record.config.sizes.includes(size)) &&
				!record.config.limited &&
				!(retry_failed && record.warnings.some((warning) => warning.includes('failed')))
		)
		.map((record) => `${record.target.commit}:${record.target.era_hash}`)
);
const anchor_meta = commit_meta(anchor);
const anchor_build = build_commit(anchor, { log_dir });
log(
	`Backfilling ${commits.length} commits against ${anchor.slice(0, 10)} (${anchor_meta.subject}); log: ${log_file}`
);

try {
	for (const [index, sha] of commits.entries()) {
		const meta = commit_meta(sha);
		const prefix = `[${index + 1}/${commits.length}] ${sha.slice(0, 10)} ${meta.commit_date.slice(0, 10)}`;
		let era_hash = null;
		try {
			era_hash = era_for(sha).hash;
		} catch {
			// No era builds it: build_commit below logs that
		}
		if (done.has(`${sha}:${era_hash}`)) {
			log(`${prefix} already in the history`);
			continue;
		}
		let build;
		try {
			build = build_commit(sha, {
				log_dir,
				quiet: true,
				retry: retry_failed
			});
		} catch (error) {
			log(`${prefix} skipped, no build: ${error.message.split('\n')[0]}`);
			continue;
		}
		const frameworks = Object.keys(build.pages).filter(
			(framework) =>
				(!frameworks_wanted || frameworks_wanted.includes(framework)) &&
				anchor_build.pages[framework]
		);
		const started = Date.now();
		const measured = await measure({
			browser,
			target: build,
			reference: anchor_build,
			frameworks,
			sizes,
			cycles,
			benches,
			progress: (text) => process.stdout.write(`\r${prefix} ${text}          `)
		});
		process.stdout.write('\n');
		if (!measured.results.length) {
			log(`${prefix} no results: ${measured.warnings.slice(0, 3).join('; ')}`);
			continue;
		}
		append_history({
			v: 1,
			kind: 'backfill',
			recorded_at: new Date().toISOString(),
			label: null,
			machine,
			suite_version: version,
			config: {
				sizes,
				cycles,
				frameworks,
				benches: benches ?? null,
				limited: !!(benches || frameworks_wanted)
			},
			target: { ...meta, branch: null, dirty: false, era: build.era, era_hash: build.era_hash },
			reference: { ...anchor_meta, era: anchor_build.era, era_hash: anchor_build.era_hash },
			results: measured.results,
			warnings: measured.warnings
		});
		log(
			`${prefix} ${build.era}, ${frameworks.join('/')}, ${Math.round((Date.now() - started) / 1000)} s${measured.warnings.length ? `, ${measured.warnings.length} warnings` : ''}`
		);
	}
} finally {
	await browser.close();
}
