import { defineConfig, mergeConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import vite_config from './vite.config.js';

// Two projects:
// - `browser`: the suites run in a headless Chromium that Playwright launches
//   and controls. `pnpm test:headed` shows the browser window instead
//   (`--browser.headless=false`). The package's `pretest` script installs the
//   browser when it's missing.
// - `ssr`: server rendering in a node environment, without a browser
//   (src/test/ssr.test.ts).
//
// vite.config.js's `test.setupFiles` imports vitest-browser-svelte and touches
// `window`, so it moves into the browser project; projects extending the root
// would otherwise inherit it.
const { setupFiles: browser_setup_files, ...shared_test } = vite_config.test ?? {};

export default mergeConfig(
	{ ...vite_config, test: shared_test },
	defineConfig({
		test: {
			clearMocks: true,
			projects: [
				{
					extends: true,
					test: {
						name: 'browser',
						browser: {
							provider: playwright(),
							headless: true,
							enabled: true,
							// at least one instance is required
							instances: [{ browser: 'chromium' }]
						},
						setupFiles: browser_setup_files,
						include: ['src/**/*.svelte.{test,spec}.{js,ts}']
					}
				},
				{
					extends: true,
					test: {
						name: 'ssr',
						environment: 'node',
						setupFiles: ['./src/test/ssr_setup.ts'],
						include: ['src/test/ssr.test.ts']
					}
				}
			]
		}
	})
);
