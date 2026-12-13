/**
 * Setup for the `ssr` project (vitest.config.ts). The project exists to catch
 * code that only works in a browser, so it must not run with a DOM: fail
 * fast if an environment ever provides one.
 */
if (typeof window !== 'undefined' || typeof document !== 'undefined') {
	throw new Error('The ssr project must run without a DOM (environment: node)');
}
