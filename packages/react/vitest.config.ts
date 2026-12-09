import { env } from 'node:process';
import { defineConfig, mergeConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import { preview } from '@vitest/browser-preview';
import vite_config from './vite.config.js';

// Locally the suites run in the browser you have open (preview provider).
// With CI set (`CI=1 pnpm test`, or on a machine without a display, where the
// preview provider refuses headless mode) the same suites run in a headless
// Chromium driven by Playwright instead (install the browser once with
// `pnpm exec playwright install chromium`).
const is_ci = Boolean(env.CI);

export default mergeConfig(
	// The suites run on a dev server
	vite_config({ command: 'serve', mode: 'test' }),
	defineConfig({
		test: {
			browser: {
				provider: is_ci ? playwright() : preview(),
				headless: is_ci,
				enabled: true,
				// at least one instance is required
				instances: [{ browser: 'chromium' }]
			},
			clearMocks: true,
			include: ['src/**/*.{test,spec}.{js,ts,tsx}']
		}
	})
);
