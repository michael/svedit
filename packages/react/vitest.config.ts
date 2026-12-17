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
// vite.config.ts's `test.setupFiles` imports vitest-browser-react and touches
// `window`, so it moves into the browser project; projects extending the root
// would otherwise inherit it.

// The suites run on a dev server
const base_config = vite_config({ command: 'serve', mode: 'test' });
const { setupFiles: browser_setup_files, ...shared_test } = base_config.test ?? {};

export default mergeConfig(
	{ ...base_config, test: shared_test },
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
						include: ['src/**/*.{test,spec}.{js,ts,tsx}'],
						exclude: ['src/test/ssr.test.ts']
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
