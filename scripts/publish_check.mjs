/**
 * Checks the packages the way users get them, before a release:
 *
 *   pnpm publish:check
 *
 * 1. Packs @svedit/core, svedit, @svedit/react and @svedit/vue with
 *    `pnpm pack` (which runs each package's build:lib) and checks that each
 *    tarball holds only the files meant to be published, no `workspace:`
 *    dependency ranges, and the full README with absolute links (see
 *    scripts/npm_readme.mjs).
 * 2. Installs the tarballs into one fresh app per framework (the quick start
 *    from the root README, see scripts/publish_check/), then type-checks it,
 *    builds it for the browser, and builds and runs it on the server,
 *    expecting the rendered document text.
 *
 * The apps live in a temporary folder, which is removed when every check
 * passes and kept for inspection otherwise. Installing needs the npm
 * registry (or a warm pnpm store) for the framework packages.
 */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const fixtures = path.join(root, 'scripts', 'publish_check');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'svedit-publish-check-'));
const packs = path.join(work, 'packs');
fs.mkdirSync(packs);

const packages = [
	{ name: '@svedit/core', dir: 'core' },
	{ name: 'svedit', dir: 'svelte' },
	{ name: '@svedit/react', dir: 'react' },
	{ name: '@svedit/vue', dir: 'vue' }
];

// Top-level entries a tarball may contain
const allowed_entries = ['dist', 'src', 'package.json', 'README.md', 'LICENSE'];
const asset_pattern = /\.(png|jpe?g|gif|svg|webp|avif|ico|woff2?|ttf|otf|eot|mp4|webm|mp3)$/i;

let failures = 0;

function run(command, args, cwd) {
	const result = spawnSync(command, args, {
		cwd,
		encoding: 'utf8',
		env: { ...process.env, CI: '1' }
	});
	return { ok: result.status === 0, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
}

function step(label, fn) {
	process.stdout.write(`  ${label} ... `);
	const error = fn();
	if (error) {
		failures++;
		console.log('FAILED');
		console.log(error.trim().replace(/^/gm, '      '));
	} else {
		console.log('ok');
	}
	return !error;
}

function dev_dependency(dir, name) {
	const manifest = JSON.parse(
		fs.readFileSync(path.join(root, 'packages', dir, 'package.json'), 'utf8')
	);
	const range = manifest.devDependencies?.[name] ?? manifest.dependencies?.[name];
	if (!range) throw new Error(`packages/${dir} has no dependency on ${name}`);
	return range;
}

// 1. Pack and inspect the tarballs
console.log('Packing');
const tarballs = {};
for (const pkg of packages) {
	step(pkg.name, () => {
		const before = new Set(fs.readdirSync(packs));
		const packed = run(
			'pnpm',
			['pack', '--pack-destination', packs],
			path.join(root, 'packages', pkg.dir)
		);
		if (!packed.ok) return packed.output;
		const file = fs.readdirSync(packs).find((name) => !before.has(name));
		if (!file) return 'pnpm pack wrote no tarball';
		tarballs[pkg.name] = path.join(packs, file);

		const listing = run('tar', ['-tzf', tarballs[pkg.name]], packs);
		if (!listing.ok) return listing.output;
		const files = listing.output
			.split('\n')
			.filter(Boolean)
			.map((entry) => entry.replace(/^package\//, ''));
		const entries = new Set(files.map((file) => file.split('/')[0]));
		const unexpected = [...entries].filter((entry) => !allowed_entries.includes(entry));
		if (unexpected.length) return `unexpected files in the tarball: ${unexpected.join(', ')}`;
		// The libraries ship no media, so these are demo assets that leaked into dist
		const assets = files.filter((file) => asset_pattern.test(file));
		if (assets.length) {
			return `demo assets in the tarball:\n${assets.slice(0, 10).join('\n')}${assets.length > 10 ? `\n… and ${assets.length - 10} more` : ''}`;
		}

		const manifest = run('tar', ['-xzOf', tarballs[pkg.name], 'package/package.json'], packs);
		if (manifest.output.includes('workspace:')) return 'package.json still has a workspace: range';

		const readme = run('tar', ['-xzOf', tarballs[pkg.name], 'package/README.md'], packs).output;
		const full_readme = fs.readFileSync(path.join(root, 'README.md'), 'utf8');
		if (readme.split('\n').length !== full_readme.split('\n').length) {
			return 'README.md is not the full root README (see scripts/npm_readme.mjs)';
		}
		if (/\]\((?![a-z][a-z0-9+.-]*:|#)[^)\s]+\)/i.test(readme.replace(/```[\s\S]*?```/g, ''))) {
			return 'README.md has relative links, which do not resolve on npm';
		}
		if (fs.existsSync(path.join(root, 'packages', pkg.dir, '.README.package.md'))) {
			return 'the short package README was not restored after packing';
		}
		return null;
	});
}
if (failures) finish();

// 2. Install into one fresh app per framework, then check, build and render it
const tool_versions = {
	svelte: {
		svelte: dev_dependency('svelte', 'svelte'),
		vite: dev_dependency('svelte', 'vite'),
		'@sveltejs/vite-plugin-svelte': dev_dependency('svelte', '@sveltejs/vite-plugin-svelte'),
		'svelte-check': dev_dependency('svelte', 'svelte-check'),
		typescript: dev_dependency('svelte', 'typescript')
	},
	react: {
		react: dev_dependency('react', 'react'),
		'react-dom': dev_dependency('react', 'react-dom'),
		'@types/react': dev_dependency('react', '@types/react'),
		'@types/react-dom': dev_dependency('react', '@types/react-dom'),
		vite: dev_dependency('react', 'vite'),
		'@vitejs/plugin-react': dev_dependency('react', '@vitejs/plugin-react'),
		typescript: dev_dependency('react', 'typescript')
	},
	vue: {
		vue: dev_dependency('vue', 'vue'),
		vite: dev_dependency('vue', 'vite'),
		'@vitejs/plugin-vue': dev_dependency('vue', '@vitejs/plugin-vue'),
		'vue-tsc': dev_dependency('vue', 'vue-tsc'),
		typescript: dev_dependency('vue', 'typescript')
	}
};

const apps = [
	{
		framework: 'svelte',
		package: 'svedit',
		entry: 'src/main.ts',
		ssr_entry: 'ssr/ssr.ts',
		check: ['svelte-check', '--tsconfig', './tsconfig.json'],
		// Svedit.svelte.d.ts has side-effect CSS imports, which only resolve
		// with skipLibCheck (the SvelteKit default)
		compiler_options: { skipLibCheck: true }
	},
	{
		framework: 'react',
		package: '@svedit/react',
		entry: 'src/main.tsx',
		ssr_entry: 'ssr/ssr.tsx',
		check: ['tsc', '-p', 'tsconfig.json'],
		compiler_options: { skipLibCheck: false, jsx: 'react-jsx' }
	},
	{
		framework: 'vue',
		package: '@svedit/vue',
		entry: 'src/main.ts',
		ssr_entry: 'ssr/ssr.ts',
		check: ['vue-tsc', '-p', 'tsconfig.json'],
		compiler_options: { skipLibCheck: false }
	}
];

for (const app of apps) {
	console.log(`\n${app.package} in a ${app.framework} app`);
	const dir = path.join(work, app.framework);
	fs.cpSync(path.join(fixtures, app.framework), dir, { recursive: true });
	for (const file of ['schema.ts', 'config.ts']) {
		const source = fs.readFileSync(path.join(fixtures, 'shared', file), 'utf8');
		fs.writeFileSync(
			path.join(dir, 'src', file),
			source.replaceAll("from 'svedit'", `from '${app.package}'`)
		);
	}
	fs.writeFileSync(
		path.join(dir, 'package.json'),
		JSON.stringify(
			{
				name: `svedit-publish-check-${app.framework}`,
				private: true,
				type: 'module',
				dependencies: {
					[app.package]: `file:${tarballs[app.package]}`,
					...tool_versions[app.framework]
				}
			},
			null,
			'\t'
		)
	);
	// The core is not on the registry yet, so point its dependency at the tarball
	fs.writeFileSync(
		path.join(dir, 'pnpm-workspace.yaml'),
		`overrides:\n  '@svedit/core': 'file:${tarballs['@svedit/core']}'\n`
	);
	fs.writeFileSync(
		path.join(dir, 'tsconfig.json'),
		JSON.stringify(
			{
				compilerOptions: {
					target: 'ES2022',
					module: 'ESNext',
					moduleResolution: 'bundler',
					lib: ['ES2022', 'DOM', 'DOM.Iterable'],
					strict: true,
					noEmit: true,
					verbatimModuleSyntax: true,
					types: [],
					...app.compiler_options
				},
				include: ['src']
			},
			null,
			'\t'
		)
	);
	fs.writeFileSync(
		path.join(dir, 'index.html'),
		`<!doctype html>\n<html>\n\t<body>\n\t\t<div id="app"></div>\n\t\t<script type="module" src="/${app.entry}"></script>\n\t</body>\n</html>\n`
	);

	if (
		!step('install', () => {
			const r = run('pnpm', ['install', '--prefer-offline'], dir);
			return r.ok ? null : r.output;
		})
	)
		continue;
	step('type check', () => {
		const r = run('pnpm', ['exec', ...app.check], dir);
		return r.ok ? null : r.output;
	});
	step('browser build', () => {
		const r = run('pnpm', ['exec', 'vite', 'build'], dir);
		return r.ok ? null : r.output;
	});
	step('server render', () => {
		const built = run(
			'pnpm',
			['exec', 'vite', 'build', '--ssr', app.ssr_entry, '--outDir', 'ssr-out'],
			dir
		);
		if (!built.ok) return built.output;
		const output_file = path.basename(app.ssr_entry).replace(/\.tsx?$/, '.js');
		const rendered = run('node', [path.join('ssr-out', output_file)], dir);
		if (!rendered.ok) return rendered.output;
		return rendered.output.includes('Hello world.')
			? null
			: `the rendered HTML lacks the document text:\n${rendered.output}`;
	});
}

finish();

function finish() {
	if (failures) {
		console.log(`\n${failures} check(s) failed. The apps are kept in ${work}`);
		process.exit(1);
	}
	fs.rmSync(work, { recursive: true, force: true });
	console.log('\nAll publish checks passed.');
	process.exit(0);
}
