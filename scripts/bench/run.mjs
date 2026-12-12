/**
 * Benchmarks a build against a reference build, interleaved (A B B A), and
 * optionally appends the result to the history (see bench/README.md).
 *
 *   pnpm bench                       the working tree against main, 2,000 blocks
 *   pnpm bench:record                the same at 2,000 and 6,000 blocks, appended to bench/history
 *   pnpm bench:compare <a> [<b>]     commit a against b (default main)
 *
 * Options:
 *   --target <ref>        measure a commit instead of the working tree
 *   --reference <ref>     the build to compare with (default: origin/main, else main);
 *                         `none` measures the target alone
 *   --sizes 2000,6000     document sizes in top-level blocks
 *   --frameworks Svelte,Vue
 *   --benches type,enter  a subset of the suite (see scripts/bench/suite.js)
 *   --cycles 2            A B B A cycles per framework and size
 *   --record              append the result to bench/history/<machine>.jsonl
 *   --label "text"        a note stored with the record, e.g. an experiment's name
 *   --json <file>         also write the full result, raw samples included
 */
import { writeFileSync } from 'node:fs';
import { chromium } from 'playwright';
import {
	BROWSER_ARGS,
	ROOT,
	append_history,
	build_commit,
	build_working_tree,
	commit_meta,
	format_table,
	git,
	machine_info,
	measure,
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

const recording = args.includes('--record');
const sizes = (list(option('sizes')) ?? (recording ? ['2000', '6000'] : ['2000'])).map(Number);
const cycles = Number(option('cycles', recording ? 2 : 1));
const frameworks_wanted = list(option('frameworks'));
const benches = list(option('benches'));
const label = option('label', null);
const json_path = option('json');
const target_ref = option('target');
const reference_ref = option('reference');

function default_reference() {
	for (const ref of ['origin/main', 'main']) {
		try {
			return { commit: resolve_commit(ref), ref };
		} catch {
			// try the next
		}
	}
	throw new Error('No main branch found; pass --reference <ref>');
}

// ===== Builds =====

const target = target_ref
	? { ...commit_meta(resolve_commit(target_ref)), ref: target_ref, branch: null, dirty: false }
	: {
			...commit_meta(resolve_commit('HEAD')),
			ref: 'working tree',
			branch: git(['rev-parse', '--abbrev-ref', 'HEAD']),
			// New files count (they are built too); the history's own appends don't
			dirty: git(['status', '--porcelain', '--', '.', ':(exclude)bench/history']) !== ''
		};
let reference = null;
if (reference_ref !== 'none') {
	const resolved = reference_ref
		? { commit: resolve_commit(reference_ref), ref: reference_ref }
		: default_reference();
	reference = { ...commit_meta(resolved.commit), ref: resolved.ref };
	// Asked for by name: build again even if an earlier build of it failed
	reference.build = build_commit(reference.commit, { retry: true });
}
target.build = target_ref ? build_commit(target.commit, { retry: true }) : build_working_tree();

const frameworks = Object.keys(target.build.pages).filter(
	(framework) =>
		(!frameworks_wanted || frameworks_wanted.includes(framework)) &&
		(!reference || reference.build.pages[framework])
);
if (!frameworks.length) throw new Error('No framework to measure in both builds');
const missing = Object.keys(target.build.pages).filter(
	(framework) =>
		(!frameworks_wanted || frameworks_wanted.includes(framework)) && !frameworks.includes(framework)
);
if (missing.length)
	console.log(`Not measured, the reference build has no harness: ${missing.join(', ')}`);
if (!(cycles >= 1) || sizes.some((size) => !(size > 0)))
	throw new Error('--cycles and --sizes need positive numbers');

// ===== Runs =====

const browser = await chromium.launch({ args: BROWSER_ARGS });
let measured;
try {
	measured = await measure({
		browser,
		target: target.build,
		reference: reference?.build ?? null,
		frameworks,
		sizes,
		cycles,
		benches,
		progress: (text) => process.stdout.write(`\r${text}          `)
	});
	process.stdout.write('\n');
} finally {
	await browser.close();
}

// ===== Result =====

const machine = machine_info(browser.version());
const record = {
	v: 1,
	kind: 'record',
	recorded_at: new Date().toISOString(),
	label,
	machine,
	suite_version: suite_version(),
	config: { sizes, cycles, frameworks, benches: benches ?? null },
	target: {
		commit: target.commit,
		commit_date: target.commit_date,
		subject: target.subject,
		branch: target.branch,
		dirty: target.dirty,
		era: target.build.era,
		era_hash: target.build.era_hash
	},
	reference: reference
		? {
				commit: reference.commit,
				commit_date: reference.commit_date,
				subject: reference.subject,
				era: reference.build.era,
				era_hash: reference.build.era_hash
			}
		: null,
	results: measured.results,
	warnings: measured.warnings
};

console.log(
	[
		`Target: ${target.ref} ${target.commit.slice(0, 10)}${target.dirty ? ' (uncommitted changes)' : ''}  ${target.subject}`,
		reference
			? `Reference: ${reference.ref} ${reference.commit.slice(0, 10)}  ${reference.subject}`
			: null,
		`Machine: ${machine.cpu}, ${machine.memory_gb} GB, ${machine.browser}; ${cycles} cycle(s)\n`,
		format_table(record)
	]
		.filter((line) => line !== null)
		.join('\n')
);

if (json_path)
	writeFileSync(json_path, JSON.stringify({ ...record, runs: measured.runs }, null, 2));
if (!measured.results.length) {
	console.error('No run produced results; nothing recorded.');
	process.exitCode = 1;
} else if (recording) {
	console.log(`Recorded in ${append_history(record).slice(ROOT.length + 1)}`);
}
