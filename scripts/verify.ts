/**
 * `pnpm verify`: everything a commit must pass, in order, stopping at the first
 * failure. The checks lane overlaps independent steps within each stage. Prints how long each step took, the slowest tests, a warning for
 * every test over the time guidance for its type and for a run that has become
 * unreasonably long, and the notices tests recorded (tests/support/test-notices.ts),
 * such as an agent trial recorded with an older skill, and the commits not yet
 * on origin/main made with an identity not on the allow-list
 * (scripts/commit-identity.ts). Neither time, a notice nor a commit's identity
 * fails the run (docs/DEVELOPING.md, "Testing"); only a test that hangs past its hang timeout
 * does, and that is the test failing.
 */
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { millisecondsOf, type Milliseconds } from '../src/lib/core/milliseconds.tiny.ts';
import { checkCommitIdentities, describeFlagged, HOW_TO_FIX } from './commit-identity.ts';
import { withoutScreenshotVariables } from './journey-screenshots.ts';
import { vitestNotices } from './test-notices.ts';
import { TIME_LIMITS } from './test-time-limits.ts';
import {
	describeTimeWarning,
	formatMs,
	formatSeconds,
	playwrightTimings,
	slowest,
	timeWarnings,
	vitestTimings,
	warningFile,
	type TestTiming
} from './test-timings.ts';

// Guidance only. CI runs independent parts of verification concurrently.
const DEFAULT_WARN_AFTER_SECONDS = 120;
const SLOWEST_SHOWN = 5;

const root = join(import.meta.dirname, '..');
const bin = (name: string): string => join(root, 'node_modules', '.bin', name);
const reportDir = join(root, '.verify');
const vitestReport = join(reportDir, 'vitest.json');
const playwrightReport = join(reportDir, 'playwright.json');

interface Command {
	readonly program: string;
	readonly args: readonly string[];
	readonly env?: Readonly<Record<string, string>>;
}

interface Step {
	readonly name: string;
	readonly commands: readonly Command[];
}

/**
 * What every step runs with: this environment, without the variables that make
 * the journeys rewrite or copy their screenshots, so verify only ever compares.
 */
const screenshotVariables = withoutScreenshotVariables(process.env);

/**
 * The release a build is made as (docs/DEVELOPING.md, "Releasing"), taken out
 * too, so a version exported in the shell never reaches verify's build: on CI
 * it is no release's.
 */
const RELEASE_VARIABLE = 'DIFF_DELVER_RELEASE_VERSION';
const releaseGiven = process.env[RELEASE_VARIABLE] !== undefined;
const stepEnvironment = Object.fromEntries(
	Object.entries(screenshotVariables.env).filter(([name]) => name !== RELEASE_VARIABLE)
);

const inCi = process.env['CI'] !== undefined;
const inGitHubActions = process.env['GITHUB_ACTIONS'] === 'true';

// Only the workflow splits verification. An ordinary invocation (including
// releases) still runs every step and audits all committed screenshots.
const args = process.argv.slice(2);
const lane = args[0];
if (
	args.length > 1 ||
	(lane !== undefined && !['checks', 'browser', 'screenshots'].includes(lane))
) {
	throw new Error('Usage: pnpm verify [checks|browser|screenshots]');
}
const browser = lane === undefined || lane === 'browser';
const screenshots = lane === undefined || lane === 'screenshots';
const hostScreenshots = screenshots && process.platform !== 'darwin';

const format: Step = {
	name: 'Format',
	commands: [{ program: bin('prettier'), args: ['--check', '.'] }]
};
const lint: Step = {
	name: 'Lint',
	commands: [{ program: bin('eslint'), args: ['.', '--max-warnings', '0'] }]
};
const types: Step = {
	name: 'Type check',
	commands: [
		{ program: bin('svelte-kit'), args: ['sync'] },
		{
			program: bin('svelte-check'),
			args: ['--tsconfig', './tsconfig.json', '--fail-on-warnings', '--output', 'human']
		}
	]
};

const build: Step = {
	name: 'Production build',
	// The app, then the command (vite.cli.config.ts), as pnpm build makes them.
	commands: [
		{ program: bin('vite'), args: ['build', '--logLevel', 'warn'] },
		{
			program: bin('vite'),
			args: ['build', '--config', 'vite.cli.config.ts', '--logLevel', 'warn']
		}
	]
};

const unit: Step = {
	name: 'Unit and integration tests',
	commands: [
		{
			program: bin('vitest'),
			// Reuse compiled modules across test workers and the many fresh CLI,
			// daemon and Tailscale processes. verify clears reportDir on every run.
			env: { NODE_COMPILE_CACHE: join(reportDir, 'compile-cache') },
			args: ['run', '--reporter=default', '--reporter=json', `--outputFile.json=${vitestReport}`]
		}
	]
};

const playwright: Command = {
	program: bin('playwright'),
	args: [
		'test',
		// Three workers on the four-core Actions runners. Leave a core for
		// Chromium and the daemons, and keep local runs on Playwright's default.
		...(inGitHubActions && lane !== undefined ? ['--workers=75%'] : []),
		`--reporter=${inCi ? 'list,github,json' : 'list,json'}`,
		...(browser ? ['tests/browser/', 'tests/support/'] : []),
		...(hostScreenshots ? ['tests/journeys/'] : [])
	],
	env: { PLAYWRIGHT_JSON_OUTPUT_FILE: playwrightReport }
};
const audit: Command = {
	program: process.execPath,
	args: [
		join(root, 'scripts', 'journeys.ts'),
		...(hostScreenshots ? ['check', playwrightReport] : ['screenshots'])
	]
};
const journeys: Step = {
	name: 'Journeys',
	commands: [...(browser || hostScreenshots ? [playwright] : []), ...(screenshots ? [audit] : [])]
};

// Only the checks lane overlaps work. SvelteKit sync and the production
// build both write generated types. Finish both before lint and Vitest read
// them. Keep a full local verification sequential and fail fast as before.
const stages: Step[][] =
	lane === 'checks'
		? [[format, types], [build], [lint, unit]]
		: lane === undefined
			? [[format], [lint], [types], [build], [unit], [journeys]]
			: [[build], [journeys]];

function run(command: Command): Promise<number> {
	return new Promise((resolve) => {
		const child = spawn(command.program, command.args, {
			cwd: root,
			stdio: 'inherit',
			env: { ...stepEnvironment, ...command.env }
		});
		child.on('error', (error) => {
			console.error(`Could not start ${command.program}: ${error.message}`);
			resolve(1);
		});
		child.on('exit', (code, signal) => {
			resolve(code ?? (signal === null ? 1 : 128));
		});
	});
}

interface StepTiming {
	readonly name: string;
	readonly ms: Milliseconds;
}

const elapsedSince = (started: number): Milliseconds => millisecondsOf(performance.now() - started);

function heading(text: string): void {
	console.log(`\n\u001b[1m${text}\u001b[0m`);
}

function readJson(path: string): unknown {
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
		return parsed;
	} catch {
		return undefined;
	}
}

function printSlowest(title: string, timings: readonly TestTiming[]): void {
	if (timings.length === 0) return;
	heading(title);
	for (const t of slowest(timings, SLOWEST_SHOWN)) {
		console.log(`  ${formatMs(t.ms).padStart(8)}  ${t.file} > ${t.name}`);
	}
}

/** GitHub's workflow command syntax: `%`, CR and LF escaped in the message. */
function gitHubEscape(text: string): string {
	return text.replaceAll('%', '%25').replaceAll('\r', '%0D').replaceAll('\n', '%0A');
}

/**
 * The commits not yet on origin/main whose author or committer is not on the
 * allow-list, as a warning; nothing when there are none or no origin/main.
 */
function printUnapprovedCommits(): void {
	const check = checkCommitIdentities(root);
	if (check.kind !== 'checked' || check.flagged.length === 0) return;
	const count = check.flagged.length;
	heading(
		`\u001b[33m⚠ ${String(count)} ${count === 1 ? 'commit' : 'commits'} not on origin/main ` +
			`${count === 1 ? 'has' : 'have'} an author or committer not on the allow-list. ` +
			'This does not fail the run; fix them before pushing.\u001b[0m'
	);
	for (const commit of check.flagged) {
		console.log(`\u001b[33m  ⚠ ${describeFlagged(commit)}\u001b[0m`);
	}
	console.log(`\u001b[33m  ${HOW_TO_FIX}\u001b[0m`);
}

// --- Main -----------------------------------------------------------------------

function warnAfter(): Milliseconds {
	const raw = process.env['VERIFY_WARN_AFTER_SECONDS'];
	if (raw === undefined || raw === '') return millisecondsOf(DEFAULT_WARN_AFTER_SECONDS * 1000);
	const parsed = Number(raw);
	if (!Number.isFinite(parsed) || parsed <= 0) {
		console.error(
			`VERIFY_WARN_AFTER_SECONDS must be a positive number of seconds, not "${raw}". ` +
				'Set it to a number such as 300, or unset it to use the default of ' +
				`${String(DEFAULT_WARN_AFTER_SECONDS)}.`
		);
		process.exit(2);
	}
	return millisecondsOf(parsed * 1000);
}

async function main(): Promise<number> {
	const runGuidance = warnAfter();
	for (const name of screenshotVariables.removed) {
		console.log(
			`Notice: ${name} is set in this shell. pnpm verify ignores it and compares every ` +
				'screenshot with the committed image; to rewrite images, run pnpm journeys:update.'
		);
	}
	if (releaseGiven) {
		console.log(
			`Notice: ${RELEASE_VARIABLE} is set in this shell. pnpm verify ignores it and makes ` +
				'a build that is no release, as CI does.'
		);
	}
	rmSync(reportDir, { recursive: true, force: true });
	mkdirSync(reportDir, { recursive: true });

	const started = performance.now();
	const timings: StepTiming[] = [];
	const failures: string[] = [];

	for (const stage of stages) {
		await Promise.all(
			stage.map(async (step) => {
				heading(`▶ ${step.name}`);
				const stepStarted = performance.now();
				for (const command of step.commands) {
					if ((await run(command)) !== 0) {
						failures.push(step.name);
						break;
					}
				}
				timings.push({ name: step.name, ms: elapsedSince(stepStarted) });
			})
		);
		if (failures.length > 0) break;
	}
	const totalMs = elapsedSince(started);

	heading('Time per step');
	for (const t of timings) console.log(`  ${formatSeconds(t.ms).padStart(8)}  ${t.name}`);

	const unitTimings = vitestTimings(readJson(vitestReport), root);
	const journeyTimings = playwrightTimings(readJson(playwrightReport), root);
	printSlowest('Slowest unit and integration tests', unitTimings);
	printSlowest('Slowest journeys', journeyTimings);

	const warnings = timeWarnings([...unitTimings, ...journeyTimings], TIME_LIMITS, {
		ms: totalMs,
		guidance: runGuidance
	});
	if (warnings.length > 0) {
		heading(
			`\u001b[33m⚠ ${String(warnings.length)} over the time guidance (docs/DEVELOPING.md, "Testing"). ` +
				'They do not fail the run; each is a prompt to look for a faster way.\u001b[0m'
		);
		for (const warning of warnings) {
			const message = describeTimeWarning(warning);
			console.log(`\u001b[33m  ⚠ ${message}\u001b[0m`);
			if (inGitHubActions) {
				const file = warningFile(warning);
				const where = file === undefined ? '' : `file=${file},`;
				console.log(`::warning ${where}title=Over the time guidance::${gitHubEscape(message)}`);
			}
		}
	}

	const notices = vitestNotices(readJson(vitestReport), root);
	if (notices.length > 0) {
		heading(
			`\u001b[33m⚠ ${String(notices.length)} ${notices.length === 1 ? 'notice' : 'notices'} from the tests. ` +
				'They do not fail the run; each says what to do.\u001b[0m'
		);
		for (const notice of notices) {
			console.log(`\u001b[33m  ⚠ ${notice.text}\u001b[0m`);
			if (inGitHubActions) {
				console.log(
					`::warning file=${notice.file},title=Notice from the tests::${gitHubEscape(notice.text)}`
				);
			}
		}
	}

	printUnapprovedCommits();

	heading(`Total ${formatSeconds(totalMs)}`);
	if (failures.length === 0) {
		console.log('\u001b[32m✔ verify passed\u001b[0m');
		return 0;
	}
	console.error(`\u001b[31m✘ ${failures.join(', ')} failed. See its output above.\u001b[0m`);
	return 1;
}

process.exitCode = await main();
