import { defineConfig, mergeConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import vite_config from './vite.config.js';

// The suites run in a headless Chromium that Playwright launches and controls.
// `pnpm test:headed` shows the browser window instead (`--browser.headless=false`).
// The package's `pretest` script installs the browser when it's missing.

export default mergeConfig(
	// The suites run on a dev server
	vite_config({ command: 'serve', mode: 'test' }),
	defineConfig({
		test: {
			browser: {
				provider: playwright(),
				headless: true,
				enabled: true,
				// at least one instance is required
				instances: [{ browser: 'chromium' }]
			},
			clearMocks: true,
			include: ['src/**/*.{test,spec}.{js,ts,tsx}']
		}
	})
);
