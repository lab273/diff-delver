import { defineConfig } from 'vitest/config';
import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import type { Plugin } from 'vite';
import { bundledPackages, withClientBundledPackages } from './scripts/bundled-packages.ts';
import { codeHash } from './scripts/code-hash.ts';
import { prepareTestEnvironment, TEST_ENVIRONMENT } from './scripts/test-environment.ts';
import {
	CORE_TEST_DIRECTORY,
	TIME_LIMITS,
	VITEST_POLL_HANG_TIMEOUT
} from './scripts/test-time-limits.ts';

// Tests are held to time guidance, which `pnpm verify` reports as warnings. The
// timeouts here are only the hang timeouts, far above the guidance, so that a test
// that hangs fails instead of blocking the run (scripts/test-time-limits.ts).

// Under Vitest, which sets `VITEST` before it loads this file, the workers start
// from this process's environment: none of git's variables that could point a
// test's git at the real repository, and no systemd service (scripts/test-environment.ts).
if (process.env['VITEST'] === 'true') prepareTestEnvironment();

/**
 * The bundled fonts as WOFF2 alone. Fontsource's styles give each face as WOFF2
 * and then as WOFF, which only a browser without WOFF2 would load; every browser
 * the pages run in takes the first, so the second only made the release larger.
 */
function woff2Only(): Plugin {
	return {
		name: 'diff-delver:woff2-only',
		enforce: 'pre',
		transform(code, id) {
			if (!/[/\\]@fontsource[/\\].+\.css$/.test(id)) return undefined;
			return {
				code: code.replace(/,\s*url\([^)]+\.woff\)\s*format\(['"]woff['"]\)/g, ''),
				map: null
			};
		}
	};
}

export default defineConfig({
	plugins: [
		woff2Only(),
		bundledPackages(import.meta.dirname),
		sveltekit({
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			// A prefix of its own, so the reviewer's PORT, ORIGIN or BODY_SIZE_LIMIT never reach it.
			// No compressed copies of the app's files: the tailnet listener compresses what it
			// serves (src/lib/server/daemon/compression.ts), on the machine nothing crosses a
			// network, and the copies would only make the release larger.
			adapter: withClientBundledPackages(
				adapter({ envPrefix: 'DIFF_DELVER_APP_', precompress: false }),
				'build'
			),
			// The app's version, which SvelteKit would otherwise take from the time of the
			// build: a hash of the code, so two builds of the same code are the same, byte
			// for byte (scripts/code-hash.ts).
			version: { name: codeHash(import.meta.dirname) },
			// The pages need nothing from anywhere but the daemon, and run only its own
			// scripts: SvelteKit adds a nonce for the ones it writes into a page. Styles
			// may be inline, as SvelteKit's own are.
			csp: {
				mode: 'nonce',
				directives: {
					'default-src': ['self'],
					'script-src': ['self'],
					'style-src': ['self', 'unsafe-inline'],
					'img-src': ['self', 'data:'],
					'font-src': ['self', 'data:'],
					'connect-src': ['self'],
					'object-src': ['none'],
					'base-uri': ['none'],
					'form-action': ['self'],
					'frame-ancestors': ['none']
				}
			}
		})
	],
	build: {
		// Every font a file of its own, never a `data:` address inlined in a style,
		// so packing the release finds each one and carries its licence
		// (scripts/release-package.ts).
		assetsInlineLimit: (file) => (/\.(woff2?|ttf|otf)$/.test(file) ? false : undefined)
	},
	test: {
		expect: { requireAssertions: true },
		// A committed `.only` would silently skip the other tests, here as in CI.
		allowOnly: false,
		passWithNoTests: true,
		projects: [
			{
				// Pure domain code. Needs no SvelteKit, so the project does not load the
				// SvelteKit plugin and starts quickly.
				extends: false,
				test: {
					name: 'core',
					// Pure modules have no machine or daemon state. Reuse a worker
					// across files here, keeping integration suites isolated.
					isolate: false,
					environment: 'node',
					include: [`${CORE_TEST_DIRECTORY}**/*.test.ts`],
					env: TEST_ENVIRONMENT,
					testTimeout: TIME_LIMITS.core.hangTimeout,
					hookTimeout: TIME_LIMITS.core.hangTimeout,
					allowOnly: false,
					expect: { requireAssertions: true }
				}
			},
			{
				// Everything else under src: sources, the store, the MCP tools, the daemon;
				// and the replay of the agent trials' recordings.
				extends: './vite.config.ts',
				test: {
					name: 'integration',
					environment: 'node',
					include: ['src/**/*.test.ts', 'scripts/**/*.test.ts', 'tests/agent-trials/**/*.test.ts'],
					exclude: [`${CORE_TEST_DIRECTORY}**`],
					globalSetup: ['tests/support/vitest-global-setup.ts'],
					// The production build, which the daemon tests serve, runs as Node runs it,
					// not through Vite's transform, as the command does.
					server: { deps: { external: [/\/build\//] } },
					env: TEST_ENVIRONMENT,
					testTimeout: TIME_LIMITS.integration.hangTimeout,
					hookTimeout: TIME_LIMITS.integration.hangTimeout,
					expect: { requireAssertions: true, poll: { timeout: VITEST_POLL_HANG_TIMEOUT } },
					allowOnly: false
				}
			}
		]
	}
});
