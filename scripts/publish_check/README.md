# Publish check fixtures

The minimal apps `scripts/publish_check.mjs` installs the packed packages into, one per framework. Each is the quick start from the root README: `shared/schema.ts` and `shared/config.ts` are copied into every app, with `svedit` in their imports replaced by the framework's package name. `src/` is type-checked and built for the browser, `ssr/ssr.ts` is built for the server and run in Node.
