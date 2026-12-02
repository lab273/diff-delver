/**
 * The environment every test runs in, set by the Vitest and Playwright configs
 * and passed on to everything a test runs: no command a test runs ever starts
 * a daemon as a systemd user service on the developer's machine (DESIGN 3.3,
 * `NO_SERVICE_VARIABLE`). `scripts/test-environment.test.ts` checks it holds.
 */
import { NO_SERVICE_VARIABLE } from '../src/lib/core/daemon/user-service.ts';

export const TEST_ENVIRONMENT: Readonly<Record<string, string>> = { [NO_SERVICE_VARIABLE]: '1' };
