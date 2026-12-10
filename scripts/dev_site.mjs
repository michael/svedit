/**
 * Runs the whole demo site in dev mode on one origin, with hot reload:
 *
 *   http://localhost:5173/        Svelte (SvelteKit dev server)
 *   http://localhost:5173/react/  React (proxied to the React Vite server)
 *   http://localhost:5173/vue/    Vue    (proxied to the Vue Vite server)
 *
 * The links are printed once all three servers are ready. The framework
 * switcher at the top of each demo works exactly as in the deployed site.
 * The React and Vue servers already serve under /react/ and /vue/ (vite
 * `base`), so the SvelteKit server just proxies those prefixes (see
 * packages/svelte/vite.config.js).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const site_port = Number(process.env.PORT ?? 5173);
const react_port = site_port + 1;
const vue_port = site_port + 2;

const servers = [
	{ name: 'react', filter: '@svedit/react', port: react_port, color: '\x1b[36m' },
	{ name: 'vue', filter: '@svedit/vue', port: vue_port, color: '\x1b[32m' },
	{
		name: 'svelte',
		filter: 'svedit',
		port: site_port,
		color: '\x1b[33m',
		env: { SVEDIT_REACT_PORT: String(react_port), SVEDIT_VUE_PORT: String(vue_port) }
	}
];

let shutting_down = false;
// Servers that printed Vite's "ready in" line; the links are shown once all are up
const ready = new Set();
const strip_ansi = (text) => text.replace(/\x1b\[[0-9;]*m/g, '');

function print_links() {
	console.log(
		`\n  site: http://localhost:${site_port}/   react: http://localhost:${site_port}/react/   vue: http://localhost:${site_port}/vue/\n`
	);
}

const children = servers.map((server) => {
	const child = spawn(
		'pnpm',
		['--filter', server.filter, 'dev', '--port', String(server.port), '--strictPort'],
		{
			cwd: root,
			env: { ...process.env, ...server.env, FORCE_COLOR: '1' },
			stdio: ['ignore', 'pipe', 'pipe'],
			// Each server gets its own process group: pnpm spawns vite as a
			// grandchild, and a signal sent to pnpm alone leaves vite running on
			// its port (reparented to PID 1) after this script exits.
			detached: true
		}
	);
	const prefix = `${server.color}[${server.name}]\x1b[0m `;
	const write_line = (stream, line) => {
		if (!line.trim()) return;
		stream.write(prefix + line + '\n');
		if (!ready.has(server.name) && /(^|\s)ready in \d/.test(strip_ansi(line))) {
			ready.add(server.name);
			if (ready.size === servers.length) print_links();
		}
	};
	const forward = (stream) => {
		// A chunk can end mid-line: keep the rest until the line is complete
		let pending = '';
		stream.flush_pending = () => {
			if (!shutting_down) write_line(stream, pending);
			pending = '';
		};
		return (chunk) => {
			// Once shutting down, pnpm reports the SIGTERM we sent as a failure: not worth showing
			if (shutting_down) return;
			const lines = (pending + chunk.toString()).split('\n');
			pending = lines.pop();
			for (const line of lines) write_line(stream, line);
		};
	};
	const out = { write: (text) => process.stdout.write(text) };
	const err = { write: (text) => process.stderr.write(text) };
	child.stdout.on('data', forward(out));
	child.stderr.on('data', forward(err));
	// 'close' fires once the output streams ended too, so nothing is lost
	child.on('close', (code, signal) => {
		if (shutting_down) return;
		out.flush_pending();
		err.flush_pending();
		// Any exit while running is unexpected: the other servers would keep
		// going with a part of the site missing
		console.error(
			`${prefix}exited ${signal ? `on ${signal}` : `with code ${code}`}, stopping the other servers`
		);
		shutdown(code || 1);
	});
	return child;
});

function shutdown(code = 0) {
	if (shutting_down) return;
	shutting_down = true;
	for (const child of children) {
		// Negative pid: the whole process group (pnpm and the vite it spawned).
		try {
			process.kill(-child.pid, 'SIGTERM');
		} catch {
			child.kill('SIGTERM');
		}
	}
	setTimeout(() => process.exit(code), 200);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());
process.on('SIGHUP', () => shutdown());
