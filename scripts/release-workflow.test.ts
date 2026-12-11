/**
 * The rules for releasing (docs/DEVELOPING.md, "How we work" and "Releasing"), held to: the
 * release workflow runs only when started by hand, packs only after every test
 * passed, lets only its last job write, checks everything again just before it
 * creates the release, runs its steps in bash with pipefail, and never touches npm; nothing else in
 * the repository makes a release or a tag; and the package stays private. The
 * weekly grammar workflow, the one other that writes, runs what it fetches only
 * in a job that may only read, and pushes only its own branch and opens only
 * its pull request from a job that runs none of the project's code, after
 * `pnpm verify`. Also the
 * release's first checks (`release-preflight.ts`), run as the workflow runs
 * them.
 */
import { execFile } from 'node:child_process';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { tempDirectory } from '../tests/support/fixture-repos.ts';
import { describeProblem, preflight, type PreflightInput } from './release-preflight.ts';

const ROOT = join(import.meta.dirname, '..');
const WORKFLOWS = join(ROOT, '.github', 'workflows');
const run = promisify(execFile);

async function workflow(name: string): Promise<string> {
	return readFile(join(WORKFLOWS, name), 'utf8');
}

/** The lines of a top-level key's block, such as `on:` or `jobs:`, without the key's own line. */
function block(text: string, key: string): readonly string[] {
	const lines = text.split('\n');
	const start = lines.indexOf(`${key}:`);
	if (start === -1) return [];
	const rest = lines.slice(start + 1);
	const end = rest.findIndex((line) => /^\S/.test(line) && !line.startsWith('#'));
	return end === -1 ? rest : rest.slice(0, end);
}

/** The names of the keys directly under a block, at two spaces. */
function keysOf(lines: readonly string[]): readonly string[] {
	return lines
		.map((line) => /^ {2}([A-Za-z_][\w-]*):/.exec(line)?.[1])
		.filter((key) => key !== undefined);
}

/** Each job of a workflow, as its lines. */
function jobs(text: string): ReadonlyMap<string, string> {
	const lines = block(text, 'jobs');
	const found = new Map<string, string>();
	let name: string | undefined;
	let body: string[] = [];
	for (const line of lines) {
		const key = /^ {2}([A-Za-z_][\w-]*):\s*$/.exec(line)?.[1];
		if (key !== undefined) {
			if (name !== undefined) found.set(name, body.join('\n'));
			name = key;
			body = [];
		} else {
			body.push(line);
		}
	}
	if (name !== undefined) found.set(name, body.join('\n'));
	return found;
}

/** A job's steps, each as its lines, in order. */
function steps(body: string): readonly string[] {
	const found: string[][] = [];
	for (const line of body.split('\n')) {
		if (/^ {6}- /.test(line)) found.push([line]);
		else if (/^ {8}/.test(line)) found.at(-1)?.push(line);
	}
	return found.map((step) => step.join('\n'));
}

/** The workflow without its comments, so a rule is not met or broken by a comment. */
function code(text: string): string {
	return text
		.split('\n')
		.filter((line) => !/^\s*#/.test(line))
		.join('\n');
}

const PUBLISHING = [
	/\bnpm\s+publish\b/,
	/\bpnpm\s+publish\b/,
	/\byarn\s+(npm\s+)?publish\b/,
	/\bnpm\s+(dist-tag|owner|access|adduser|login|token)\b/,
	/NODE_AUTH_TOKEN/,
	/NPM_TOKEN/,
	/registry-url/,
	/registry\.npmjs\.org/
];

describe('the release workflow', () => {
	it('runs only when a person starts it, with a version and the commit they expect', async () => {
		const text = await workflow('release.yml');
		const on = block(text, 'on');
		expect(keysOf(on)).toEqual(['workflow_dispatch']);
		expect(on.join('\n')).toMatch(/^ {6}version:$/m);
		expect(on.join('\n')).toMatch(/^ {6}commit:$/m);
		expect(text).not.toMatch(/^on:[ \t]*\S/m);
	});

	it('packs only after every test passed, and releases only after the packed package was tried', async () => {
		const text = code(await workflow('release.yml'));
		const found = jobs(text);
		expect([...found.keys()]).toEqual(['check', 'verify', 'package', 'release']);
		expect(found.get('verify')).toMatch(/needs: check/);
		expect(found.get('verify')).toMatch(/run: pnpm verify\n/);
		expect(found.get('package')).toMatch(/needs: \[check, verify\]/);
		expect(found.get('package')).toMatch(/pnpm release:check /);
		expect(found.get('release')).toMatch(/needs: \[check, verify, package\]/);
		// A job that ran after a failure, or a step whose failure is ignored, could release untested code.
		expect(text).not.toMatch(/always\(\)|cancelled\(\)|continue-on-error|!\s*failure\(\)/);
		for (const [name, body] of found) {
			const conditions = body.split('\n').filter((line) => /^ {4}if:/.test(line));
			expect(conditions, `job ${name} has a condition`).toEqual([]);
		}
	});

	it('checks everything again, from the same scripts, just before it creates the release', async () => {
		const found = jobs(code(await workflow('release.yml')));
		const first = steps(found.get('check') ?? '');
		const last = steps(found.get('release') ?? '');
		const firstCheck = first.findIndex((step) =>
			step.includes('node scripts/release-preflight.ts')
		);
		expect(first[firstCheck - 1]).toMatch(/run: scripts\/release-names\.sh$/);
		expect(first[firstCheck]).toMatch(/STAGE: before-tests\n/);

		// A re-run of the releasing job alone repeats none of the first job, so
		// the check right before creating the release is the one that counts.
		const creates = last.findIndex((step) => step.includes('gh release create'));
		expect(creates).toBeGreaterThan(1);
		expect(last.filter((step) => step.includes('gh release create'))).toHaveLength(1);
		expect(last[creates - 1]).toMatch(/run: node scripts\/release-preflight\.ts$/);
		expect(last[creates - 1]).toMatch(/STAGE: before-release\n/);
		expect(last[creates - 1]).toMatch(/RELEASE_VERSION: \$\{\{ inputs\.version \}\}\n/);
		expect(last[creates - 1]).toMatch(/EXPECTED_COMMIT: \$\{\{ inputs\.commit \}\}\n/);
		expect(last[creates - 2]).toMatch(/run: scripts\/release-names\.sh$/);
		expect(last[creates]).toMatch(/--latest\b/);
	});

	it('runs every step in bash, so a failing command in a pipeline fails its step', async () => {
		for (const name of ['release.yml', 'verify.yml', 'grammars.yml', 'pages.yml']) {
			const text = code(await workflow(name));
			expect(text, name).toMatch(/^defaults:\n {2}run:\n {4}shell: bash$/m);
			expect(text, name).not.toMatch(/^\s+shell:(?! bash$)/m);
		}
	});

	it('says what to do when the releasing job fails after it began creating the release', async () => {
		const last = steps(jobs(code(await workflow('release.yml'))).get('release') ?? '');
		const said = last.at(-1) ?? '';
		expect(said).toMatch(/if: failure\(\) && steps\.create\.outcome != 'skipped'\n/);
		expect(said).toContain('delete the release and the tag $TAG on GitHub');
		expect(last.find((step) => step.includes('gh release create'))).toMatch(/id: create\n/);
	});

	it('gives no permission to the workflow, and lets only the releasing job write', async () => {
		const text = code(await workflow('release.yml'));
		expect(text).toMatch(/^permissions: \{\}$/m);
		expect(text).not.toMatch(/write-all/);
		for (const [name, body] of jobs(text)) {
			const permissions = /^ {4}permissions:\n((?: {6}.+\n?)+)/m.exec(body)?.[1]?.trim();
			expect(permissions, `job ${name}`).toBe(
				name === 'release' ? 'contents: write' : 'contents: read'
			);
		}
	});

	it('never touches npm', async () => {
		const text = code(await workflow('release.yml'));
		for (const rule of PUBLISHING) expect(text).not.toMatch(rule);
	});

	it('is the only thing that makes a release, a release tag or a release asset', async () => {
		const names = await readdir(WORKFLOWS);
		expect(names.toSorted()).toEqual(['grammars.yml', 'pages.yml', 'release.yml', 'verify.yml']);
		for (const name of names.filter((other) => other !== 'release.yml')) {
			let text = code(await workflow(name));
			if (name === 'grammars.yml') {
				// Its own branch, and the permission to push it, are its one write (below).
				text = text.replace(/^ {6}contents: write$/m, '');
			}
			expect(text, name).not.toMatch(
				/gh release|releases|git tag|git push|contents: write|write-all/
			);
			for (const rule of PUBLISHING) expect(text, name).not.toMatch(rule);
		}
	});
});

describe('the workflows that build what is released or proposed', () => {
	it('use no Actions cache, which code any job runs could have written', async () => {
		for (const name of ['release.yml', 'grammars.yml']) {
			const text = code(await workflow(name));
			expect(text, name).not.toMatch(/^\s+cache(-dependency-path)?:/m);
			expect(text, name).not.toMatch(/uses: actions\/cache/);
			const setups = text.split('uses: actions/setup-node@').length - 1;
			expect(setups, name).toBeGreaterThan(0);
			expect(text.match(/^\s+package-manager-cache: false$/gm), name).toHaveLength(setups);
		}
	});
});

describe('every workflow that runs pnpm verify', () => {
	it('installs jj first, which the test of a build in a jj workspace needs and GitHub does not have', async () => {
		let verifying = 0;
		for (const name of ['verify.yml', 'release.yml', 'grammars.yml']) {
			for (const [job, body] of jobs(code(await workflow(name)))) {
				const all = steps(body);
				const verify = all.findIndex((step) =>
					step.split('\n').some((line) => !/^\s*echo /.test(line) && /\bpnpm verify\b/.test(line))
				);
				if (verify === -1) continue;
				verifying += 1;
				const jj = all.findIndex((step) => /run: scripts\/ci-install-jj\.sh$/m.test(step));
				expect(jj, `${name} ${job}`).toBeGreaterThan(-1);
				expect(jj, `${name} ${job}`).toBeLessThan(verify);
			}
		}
		expect(verifying).toBe(3);
	});
});

describe('the weekly grammar workflow', () => {
	/** The workflow's jobs, as their steps, the update's and the proposal's. */
	async function grammarJobs(): Promise<{
		text: string;
		update: string;
		propose: string;
		updating: readonly string[];
		proposing: readonly string[];
	}> {
		const text = code(await workflow('grammars.yml'));
		const found = jobs(text);
		const update = found.get('update') ?? '';
		const propose = found.get('propose') ?? '';
		expect([...found.keys()]).toEqual(['update', 'propose']);
		return { text, update, propose, updating: steps(update), proposing: steps(propose) };
	}

	/** A job's permissions, sorted. */
	function permissionsOf(body: string): readonly string[] {
		const lines = body.split('\n');
		const start = lines.indexOf('    permissions:');
		if (start === -1) return [];
		const rest = lines.slice(start + 1);
		const end = rest.findIndex((line) => !/^ {6}\S/.test(line));
		return (end === -1 ? rest : rest.slice(0, end)).map((line) => line.trim()).toSorted();
	}

	it('runs each week and when a person starts it, and gives write permission to the job that proposes alone', async () => {
		const raw = await workflow('grammars.yml');
		expect(keysOf(block(raw, 'on'))).toEqual(['schedule', 'workflow_dispatch']);
		expect(block(raw, 'on').join('\n')).toMatch(/^ {4}- cron: '[0-9 *,/-]+'$/m);
		const { text, update, propose } = await grammarJobs();
		expect(text).toMatch(/^permissions: \{\}$/m);
		expect(permissionsOf(update)).toEqual(['contents: read']);
		expect(permissionsOf(propose)).toEqual(['contents: write', 'pull-requests: write']);
		expect(propose).toMatch(/^ {4}needs: update$/m);
		expect(propose).toMatch(/^ {4}if: needs\.update\.outputs\.moved == 'true'$/m);
		expect(text).not.toMatch(/write-all|secrets\./);
	});

	it('keeps every token from code fetched from the network', async () => {
		const { text, update, propose, proposing } = await grammarJobs();
		// No checkout leaves a token in git's settings.
		const checkouts = text.split('uses: actions/checkout@').length - 1;
		expect(checkouts).toBe(2);
		expect(text.match(/^ {10}persist-credentials: false$/gm)).toHaveLength(checkouts);
		// The job that runs what it fetches is given no token.
		expect(update).not.toMatch(/github\.token|GITHUB_TOKEN|GH_TOKEN/);
		// The job that holds one runs none of the project's code, nor anything it installs; it
		// only says those words to people.
		const commands = propose
			.split('\n')
			.filter((line) => !/^\s*echo /.test(line))
			.join('\n')
			.replace('pnpm-lock.yaml', '');
		expect(commands).not.toMatch(
			/\bpnpm\b|\bnpm\b|\bnpx\b|\bnode\b|setup-node|action-setup|scripts\//
		);
		// It has the token only where it pushes, as a header for that command, and where gh opens the pull request.
		const holding = proposing.filter((step) => step.includes('github.token'));
		expect(holding.map((step) => /name: (.*)/.exec(step)?.[1])).toEqual([
			'Push grammar-updates',
			'Open or update the pull request'
		]);
		expect(holding[0]).toMatch(
			/git -c "http\.\$SERVER\/\.extraheader=AUTHORIZATION: basic \$auth"/
		);
	});

	it('pins every action it uses to a commit, with the version it is', async () => {
		for (const name of ['grammars.yml', 'pages.yml']) {
			const uses = (await workflow(name)).split('\n').filter((line) => /^\s+(- )?uses:/.test(line));
			expect(uses.length, name).toBeGreaterThan(0);
			for (const line of uses) {
				expect(line, name).toMatch(/uses: [\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
			}
		}
	});

	it('moves the pins, and stops when none moved; else takes the patch, verifies, and hands it on', async () => {
		const { updating } = await grammarJobs();
		const at = (pattern: RegExp): number => updating.findIndex((step) => pattern.test(step));
		const update = at(/run: pnpm grammars:update /);
		const moved = at(/id: moved\n/);
		const patch = at(/git diff --cached --binary/);
		const verify = at(/run: pnpm verify$/m);
		const upload = at(/uses: actions\/upload-artifact@/);
		expect([update, moved, patch, verify, upload].every((index) => index > -1)).toBe(true);
		expect(update).toBeLessThan(moved);
		expect(moved).toBeLessThan(patch);
		expect(patch).toBeLessThan(verify);
		expect(verify).toBe(upload - 1);
		for (const step of updating.slice(moved + 1)) {
			expect(step).toMatch(/^ {8}if: steps\.moved\.outputs\.moved == 'true'$/m);
		}
		expect(updating[moved]).toMatch(/git status --porcelain/);
		expect(updating.join('\n')).not.toMatch(/git push|git commit/);
	});

	it("applies only a patch of the grammars' pins, commits it as the agent, and pushes only its branch, never over work of another", async () => {
		const { text, proposing } = await grammarJobs();
		const at = (pattern: RegExp): number => proposing.findIndex((step) => pattern.test(step));
		const download = at(/uses: actions\/download-artifact@/);
		const apply = at(/git apply --index/);
		const check = at(/name: Check that only the pins moved/);
		const commit = at(/commit --quiet/);
		const guard = at(/id: guard\n/);
		const push = at(/name: Push grammar-updates/);
		const opens = at(/gh pr create/);
		const order = [download, apply, check, commit, guard, push, opens];
		expect(order.every((index) => index > -1)).toBe(true);
		expect(order).toEqual(order.toSorted((a, b) => a - b));
		const applying = proposing[apply] ?? '';
		for (const allowed of [
			'package.json | pnpm-lock.yaml) ;;',
			'src/lib/server/code/grammars/kotlin/grammar.json) ;;',
			'src/lib/server/code/grammars/kotlin/LICENSE) ;;',
			'src/lib/server/code/grammars/kotlin/tree-sitter-kotlin.wasm) ;;'
		]) {
			expect(applying).toContain(`              ${allowed}\n`);
		}
		expect(applying.match(/^ {14}\S.*\) ;;$/gm)).toHaveLength(4);
		expect(applying).toMatch(/\*\)\n {16}echo "::error::.*\n {16}exit 1/);
		expect(applying).toMatch(/if \[ "\$mode" != 100644 \]/);
		expect(proposing[commit]).toContain(
			'-c user.name="Agent Plog" -c user.email="plog-agents@lab273.com"'
		);
		const guarding = proposing[guard] ?? '';
		expect(guarding).toContain(
			'git ls-remote origin refs/heads/grammar-updates refs/grammar-updates/pushed'
		);
		expect(guarding).toContain('if [ -z "$branch" ] || [ "$branch" = "$pushed" ]; then');
		expect(guarding).not.toMatch(/github\.token|plog-agents/);
		expect(guarding).toMatch(/>> "\$GITHUB_STEP_SUMMARY"/);
		expect(guarding).toMatch(/^ {10}echo "::warning /m);
		for (const step of proposing.slice(guard + 1)) {
			expect(step).toMatch(/^ {8}if: steps\.guard\.outputs\.push == 'true'$/m);
		}
		// One push, of the branch and the record of it together, each with a lease on what the guard saw.
		const pushing = proposing[push] ?? '';
		expect(text.match(/^\s*(git( -c \S+)* )?push\b.*$/gm)?.map((line) => line.trim())).toEqual([
			'push --atomic \\'
		]);
		expect(pushing).toContain('--force-with-lease="refs/heads/grammar-updates:$BRANCH"');
		expect(pushing).toContain('--force-with-lease="refs/grammar-updates/pushed:$PUSHED"');
		expect(pushing).toMatch(
			/^ {12}origin HEAD:refs\/heads\/grammar-updates HEAD:refs\/grammar-updates\/pushed$/m
		);
		expect(text).not.toMatch(/continue-on-error|always\(\)/);
	});

	it("refuses a patch that changes more of package.json or Kotlin's record than the pins", async () => {
		const { proposing } = await grammarJobs();
		const checking =
			proposing.find((step) => step.includes('name: Check that only the pins moved')) ?? '';
		// Everything but the grammars' entries is the same as at the commit.
		expect(checking).toContain('git show HEAD:package.json');
		expect(checking).toContain(
			'def others: reduce $names[] as $n (.; del(.dependencies[$n], .devDependencies[$n]));'
		);
		expect(checking).toContain(
			'names=\'["tree-sitter-java","tree-sitter-javascript","tree-sitter-python","tree-sitter-rust","tree-sitter-typescript","web-tree-sitter"]\''
		);
		// A version that moved is three whole numbers, and stays out of dependencies.
		expect(checking).toContain('$old[0].dependencies[$n] == $new[0].dependencies[$n]');
		expect(checking).toContain('test("^[0-9]+\\\\.[0-9]+\\\\.[0-9]+\\\\z")');
		// Of Kotlin's record, only the commit, the CLI's version and sha256, and the file's sha256 move.
		expect(checking).toContain('def others: del(.commit, .cli.version, .cli.sha256, .sha256);');
		expect(checking).toContain(
			'($new[0].commit | type == "string" and test("^[0-9a-f]{40}\\\\z"))'
		);
		expect(checking.match(/test\("\^\[0-9a-f\]\{64\}\\\\z"\)/g)).toHaveLength(2);
		// Every check refuses with jq's exit status, says why in the summary, and fails the run.
		expect(checking.match(/jq -e -n /g)).toHaveLength(3);
		expect(checking.match(/^ {12}refuse "/gm)).toHaveLength(3);
		expect(checking).toMatch(/>> "\$GITHUB_STEP_SUMMARY"/);
		expect(checking).toMatch(/echo "::error::\$1 Nothing was pushed\."\n {12}exit 1/);
	});

	it('opens or updates the pull request, and when GitHub refuses, says so, why and where to open it', async () => {
		const { proposing } = await grammarJobs();
		const opening = proposing.find((step) => step.includes('gh pr create')) ?? '';
		expect(opening).toMatch(/gh pr create --base main --head grammar-updates/);
		expect(opening).toMatch(/gh pr edit "\$open"/);
		expect(opening).toContain('Review it as any package before it reaches main');
		expect(opening).not.toMatch(/before it is merged/);
		expect(opening).toContain('First read the diff of package.json,');
		expect(opening).toContain("Do not merge it with GitHub's button");
		// Only that refusal is passed over; any other failure fails the run.
		expect(opening).toContain(
			'if ! grep -q "not permitted to create or approve pull requests" "$RUNNER_TEMP/gh.txt"; then\n            exit "$status"'
		);
		expect(opening).toMatch(/>> "\$GITHUB_STEP_SUMMARY"/);
		expect(opening).toMatch(/sed 's\/\^\/> \/' "\$RUNNER_TEMP\/gh\.txt"/);
		expect(opening).toMatch(/compare\/main\.\.\.grammar-updates/);
		expect(opening).toMatch(/^ {10}echo "::warning /m);
	});
});

describe('the package', () => {
	it('stays private, with nothing that publishes it', async () => {
		const manifest: unknown = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
		expect(manifest).toMatchObject({ private: true });
		const text = JSON.stringify(manifest);
		expect(text).not.toMatch(/publishConfig|publish/);
	});
});

const fine: PreflightInput = {
	stage: 'before-tests',
	version: '0.3.0',
	expectedCommit: 'abc1234',
	commit: 'abc1234def5678abc1234def5678abc1234def56',
	ref: 'refs/heads/main',
	tags: ['v0.1.0', 'v0.2.0', 'something-else'],
	releases: ['v0.1.0', 'v0.2.0']
};

function problemsOf(input: PreflightInput): readonly string[] {
	const checked = preflight(input);
	return checked.ok ? [] : checked.error.map((problem) => problem.kind);
}

describe("the release's first checks", () => {
	it('pass a later version, on main, at the commit expected', () => {
		expect(preflight(fine)).toEqual({ ok: true, value: { version: '0.3.0', tag: 'v0.3.0' } });
		expect(preflight({ ...fine, tags: [], releases: [] }).ok).toBe(true);
		expect(preflight({ ...fine, expectedCommit: 'ABC1234DEF' }).ok).toBe(true);
	});

	it('refuse a version that is malformed, not after the newest release, or taken', () => {
		expect(problemsOf({ ...fine, version: 'v0.3.0' })).toEqual(['InvalidVersion']);
		expect(problemsOf({ ...fine, version: '0.3' })).toEqual(['InvalidVersion']);
		expect(problemsOf({ ...fine, version: '0.1.5' })).toEqual(['NotNewer']);
		expect(problemsOf({ ...fine, version: '0.10.0', releases: ['v0.9.0'] })).toEqual([]);
		expect(problemsOf({ ...fine, version: '0.2.0' })).toEqual(['TagExists', 'ReleaseExists']);
		expect(problemsOf({ ...fine, releases: [...fine.releases, 'v0.3.0'] })).toEqual([
			'ReleaseExists'
		]);
		expect(problemsOf({ ...fine, version: '0.2.5', tags: [...fine.tags, 'v0.4.0'] })).toEqual([
			'NotNewer'
		]);
	});

	it('before the release, refuse a name taken by a release, a draft or a tag, and a version a newer release passed', () => {
		const last: PreflightInput = { ...fine, stage: 'before-release' };
		expect(preflight(last).ok).toBe(true);
		expect(problemsOf({ ...last, releases: [...fine.releases, 'v0.3.0'] })).toEqual(['NameTaken']);
		expect(problemsOf({ ...last, tags: [...fine.tags, 'v0.3.0'] })).toEqual(['NameTaken']);
		expect(problemsOf({ ...last, version: '0.2.0' })).toEqual(['NameTaken']);
		// A re-run of a run for 0.3.0 after 0.4.0 was released.
		expect(
			problemsOf({
				...last,
				tags: [...fine.tags, 'v0.4.0'],
				releases: [...fine.releases, 'v0.4.0']
			})
		).toEqual(['NotNewer']);
		const taken = preflight({ ...last, releases: [...fine.releases, 'v0.3.0'] });
		expect(taken.ok ? [] : taken.error.map(describeProblem)).toEqual([
			'A release or a tag named v0.3.0 already exists, perhaps as a draft, which only this last check can see, or left by an earlier attempt of this run. Nothing was released. Look at the releases and tags on GitHub: if that release was made by mistake or is incomplete, delete the release and the tag v0.3.0, then start the release again; otherwise start it again with a later version.'
		]);
	});

	it('refuse a run on another branch, or on a commit other than the one expected', () => {
		expect(problemsOf({ ...fine, ref: 'refs/heads/feature' })).toEqual(['NotMain']);
		expect(problemsOf({ ...fine, ref: 'refs/tags/v0.3.0' })).toEqual(['NotMain']);
		expect(problemsOf({ ...fine, expectedCommit: 'def5678' })).toEqual(['UnexpectedCommit']);
		expect(problemsOf({ ...fine, expectedCommit: 'abc12' })).toEqual(['InvalidExpectedCommit']);
		expect(problemsOf({ ...fine, expectedCommit: 'main' })).toEqual(['InvalidExpectedCommit']);
		expect(
			problemsOf({ ...fine, ref: 'refs/heads/x', version: 'next', expectedCommit: '' })
		).toEqual(['NotMain', 'InvalidExpectedCommit', 'InvalidVersion']);
	});

	it('say what is wrong and what to do', () => {
		const checked = preflight({ ...fine, version: '0.1.5', expectedCommit: 'def5678' });
		expect(checked.ok).toBe(false);
		if (checked.ok) return;
		expect(checked.error.map(describeProblem)).toEqual([
			"main is at abc1234def56, not def5678, the commit you expected: something was pushed after you looked, or the id is wrong. Look at main's history, then start the release again with the commit you mean to release.",
			'Version 0.1.5 is not after the newest release, 0.2.0. Give a later version, such as 0.2.1, and start the release again.'
		]);
	});

	it('run as the workflow runs them, writing the version and tag for the later jobs', async () => {
		const folder = await tempDirectory();
		const tags = join(folder, 'tags.txt');
		const releases = join(folder, 'releases.txt');
		const output = join(folder, 'output');
		await writeFile(tags, 'v0.1.0\nv0.2.0\n');
		await writeFile(releases, 'v0.2.0\n');
		await writeFile(output, '');
		const env = {
			PATH: process.env['PATH'] ?? '',
			STAGE: 'before-tests',
			RELEASE_VERSION: '0.3.0',
			EXPECTED_COMMIT: 'abc1234',
			COMMIT: fine.commit,
			REF: 'refs/heads/main',
			TAGS_FILE: tags,
			RELEASES_FILE: releases,
			GITHUB_OUTPUT: output
		};
		const script = join(import.meta.dirname, 'release-preflight.ts');
		const passed = await run(process.execPath, [script], { env });
		expect(passed.stdout).toContain('Releasing 0.3.0 as v0.3.0');
		expect(await readFile(output, 'utf8')).toBe('version=0.3.0\ntag=v0.3.0\n');

		await writeFile(output, '');
		const refused = await exitOf(process.execPath, [script], { ...env, RELEASE_VERSION: '0.2.0' });
		expect(refused.code).toBe(1);
		expect(refused.stdout).toContain(
			'::error title=The release was refused::A tag named v0.2.0 already exists'
		);
		expect(await readFile(output, 'utf8')).toBe('');
	});

	it('refuse to run without being told which check they are', async () => {
		const script = join(import.meta.dirname, 'release-preflight.ts');
		const refused = await exitOf(process.execPath, [script], {
			PATH: process.env['PATH'] ?? '',
			RELEASE_VERSION: '0.3.0'
		});
		expect(refused.code).toBe(1);
		expect(refused.stdout).toContain('not before-tests or before-release');
	});
});

describe('listing the names a release could clash with', () => {
	it('fails when the tags cannot be listed, rather than finding none', async () => {
		// A repository with no remote called origin: git ls-remote fails.
		const folder = await tempDirectory();
		await run('git', ['init', '--quiet', folder]);
		const tags = join(folder, 'tags.txt');
		const listed = await exitOf(
			join(import.meta.dirname, 'release-names.sh'),
			[],
			{
				PATH: process.env['PATH'] ?? '',
				HOME: folder,
				GIT_CONFIG_NOSYSTEM: '1',
				TAGS_FILE: tags,
				RELEASES_FILE: join(folder, 'releases.txt')
			},
			folder
		);
		expect(listed.code).not.toBe(0);
		await expect(readFile(tags, 'utf8')).rejects.toThrow();
	});
});

/** Runs a program to its end, giving its exit code and what it printed, whether or not it failed. */
function exitOf(
	program: string,
	args: readonly string[],
	env: NodeJS.ProcessEnv,
	cwd?: string
): Promise<{ code: number; stdout: string }> {
	return new Promise((done) => {
		execFile(program, args, { env, ...(cwd === undefined ? {} : { cwd }) }, (error, stdout) => {
			done({ code: error === null ? 0 : typeof error.code === 'number' ? error.code : 1, stdout });
		});
	});
}
