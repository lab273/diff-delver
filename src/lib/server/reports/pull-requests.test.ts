/**
 * GitHub pull requests through the real service (DESIGN 3.1, 6.1, 6.2), with
 * real repositories and the stand-in GitHub: listing them, opening one,
 * following it as commits are pushed, and what is said when GitHub refuses.
 */
import { readFile, readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parsePullRequestUrl } from '#lib/core/github/pull-request.ts';
import type { ListedPullRequest } from '#lib/core/github/listed-pull-request.ts';
import { settableClock, type SettableClock } from '#lib/core/clock.ts';
import { parseGitHubToken } from '#lib/core/github/github-token.tiny.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseSourceSpec, type SourceSpec } from '#lib/core/sources/source-spec.ts';
import { listingsAround } from '../../../../tests/support/directory-listing.ts';
import { partialClone } from '../../../../tests/support/partial-clone.ts';
import { tempDirectory, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { absolutePath, GitRepo } from '../../../../tests/support/git-repo.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import {
	startGitHubStandIn,
	STAND_IN_TOKEN,
	type GitHubStandIn
} from '../../../../tests/support/github-stand-in.ts';
import {
	shopUpstream,
	cloneShop,
	DISCOUNT_PULL,
	RECEIPT_PULL,
	serveShop,
	SHOP_NAME,
	SHOP_OWNER,
	SHOP_REMOTE
} from '../../../../tests/support/pull-request-fixture.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import {
	describeReportError,
	PULL_REQUEST_CHECK_EVERY_MS,
	PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS,
	ReportService,
	type OpenOutcome
} from './index.ts';

const FIRST = value(parseRevisionNumber(1));
const DISCOUNT = value(parseSourceSpec('https://github.com/acme/shop/pull/7'));
const RECEIPT = value(parseSourceSpec('https://github.com/acme/shop/pull/8'));

function path(text: string): RepoPath {
	return value(parseRepoPath(text));
}

function created(outcome: OpenOutcome): ReportId {
	if (outcome.kind !== 'created') throw new Error(`expected a new report, got ${outcome.kind}`);
	return outcome.report.id;
}

interface World {
	readonly upstream: GitRepo;
	readonly clone: GitRepo;
	readonly data: AbsolutePath;
	readonly github: GitHubStandIn;
	readonly clock: SettableClock;
	readonly service: ReportService;
	/** The token the service finds now: set it to sign in or out. */
	readonly signIn: { token: string | undefined };
}

const standIns: GitHubStandIn[] = [];
afterEach(async () => {
	await Promise.all(standIns.splice(0).map((s) => s.close()));
});

async function world(
	options: { private?: boolean; token?: string; fetchSeconds?: number } = {}
): Promise<World> {
	const root = await tempDirectory();
	const upstream = await useFixture(shopUpstream);
	const clone = await cloneShop(upstream, join(root, 'shop'));
	const github = await startGitHubStandIn();
	standIns.push(github);
	await serveShop(github, upstream, options);
	const data = absolutePath(join(root, 'data'));
	const clock = settableClock(at(1_700_000_100_000));
	const who = await reviewer();
	const signIn = { token: options.token };
	const access = github.access(
		undefined,
		options.fetchSeconds === undefined ? {} : { fetchSeconds: options.fetchSeconds }
	);
	const service = value(
		await ReportService.open({
			dataDirectory: data,
			clock,
			ids: sequentialIds(),
			repository: { gitEnv: who.gitEnv },
			github: {
				...access,
				token: () =>
					Promise.resolve(
						signIn.token === undefined ? undefined : value(parseGitHubToken(signIn.token))
					)
			}
		})
	);
	onTestFinished(() => {
		service.close();
	});
	return { upstream, clone, data, github, clock, service, signIn };
}

async function open(w: World, spec: SourceSpec = DISCOUNT): Promise<OpenOutcome> {
	return value(await w.service.open(w.clone.dir, spec));
}

/** The partial clone's server, and a clone of it with only `feat`'s newest commit. */
async function shallowClone(): Promise<{ server: GitRepo; clone: GitRepo }> {
	const { server } = await partialClone('blob:none');
	const dir = absolutePath(join(await tempDirectory(), 'shallow'));
	await server.git('clone', '--quiet', '--depth=1', '--branch=feat', `file://${server.dir}`, dir);
	return { server, clone: GitRepo.open(dir) };
}

/**
 * A blobless or a shallow clone of the partial clone's server, served on a
 * stand-in as acme/shop with pull request #7 on `feat`, and a service with
 * the stand-in's access, `fetchSeconds` its limit for a download.
 */
async function notBorrowed(
	kind: 'blobless' | 'shallow',
	fetchSeconds?: number
): Promise<{ service: ReportService; clone: GitRepo }> {
	const github = await startGitHubStandIn();
	standIns.push(github);
	const { server, clone } =
		kind === 'blobless' ? await partialClone('blob:none') : await shallowClone();
	github.addRepository(SHOP_OWNER, SHOP_NAME, server);
	await github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, head: 'feat' });
	await clone.git('remote', 'set-url', 'origin', SHOP_REMOTE);
	const who = await reviewer();
	const service = value(
		await ReportService.open({
			dataDirectory: absolutePath(join(await tempDirectory(), 'data')),
			clock: settableClock(at(1_700_000_100_000)),
			ids: sequentialIds(),
			repository: { gitEnv: who.gitEnv },
			github: github.access(undefined, fetchSeconds === undefined ? {} : { fetchSeconds })
		})
	);
	onTestFinished(() => {
		service.close();
	});
	return { service, clone };
}

/** Pushes a commit to the pull request's branch on the stand-in. */
async function push(w: World, file: string, text: string, message: string): Promise<void> {
	await w.upstream.git('checkout', '--quiet', 'discount');
	await w.upstream.write(file, text);
	await w.upstream.commit(message);
	await w.upstream.git('checkout', '--quiet', 'main');
	await w.github.setPull(SHOP_OWNER, SHOP_NAME, DISCOUNT_PULL);
}

/** Every file under `dir`, read whole, as one text. */
async function everything(dir: string): Promise<string> {
	const names = await readdir(dir, { recursive: true, withFileTypes: true });
	const files = names.filter((n) => n.isFile()).map((n) => join(n.parentPath, n.name));
	return (await Promise.all(files.map((f) => readFile(f, 'latin1')))).join('\n');
}

/** A listed pull request's author's login, or what GitHub said instead. */
function login(pull: ListedPullRequest): string {
	return pull.author.kind === 'account' ? pull.author.login : pull.author.kind;
}

describe('linking a local Delve to GitHub', () => {
	const discount = value(parsePullRequestUrl('https://github.com/acme/shop/pull/7'));
	const receipt = value(parsePullRequestUrl('https://github.com/acme/shop/pull/8'));
	it('links a saved working tree, keeps the draft and ticks and follows future pushes', async () => {
		const w = await world();
		await w.clone.git('checkout', 'origin/discount', '--', '.');
		const id = created(await open(w, { kind: 'working-tree' }));
		const { service } = w;
		value(
			await service.markReviewed(id, FIRST, { kind: 'file', path: path('src/discount.ts') }, true)
		);
		const draft = value(
			service.saveOverallReview(id, value(service.overallReview(id)).edits, 'Looks good.')
		);
		const before = value(await service.load(id));
		await w.clone.git('reset', '--hard', 'HEAD');
		const linked = value(await service.linkPullRequest(id, FIRST, discount));
		expect(value(await service.linkPullRequest(id, FIRST, discount))).toEqual(linked);
		const page = value(await service.load(id));
		expect(page.report.source).toMatchObject({
			kind: 'github',
			status: 'open',
			branches: { base: 'main', head: 'discount' },
			title: DISCOUNT_PULL.title
		});
		expect(page.revision).toMatchObject({
			id: before.revision.id,
			snapshot: before.revision.snapshot,
			headCommit: (await w.upstream.snapshot('discount')).commit
		});
		expect(page.progress).toEqual(before.progress);
		expect(value(service.overallReview(id))).toEqual(draft);
		expect(await open(w)).toMatchObject({ kind: 'resumed', report: { id } });
		expect(await service.linkPullRequest(id, FIRST, receipt)).toMatchObject({
			error: { reason: 'linked' }
		});
		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');
		expect(value(await service.update(id))).toMatchObject({
			kind: 'updated',
			report: { revision: 2 },
			summary: { reviewedKept: 4 }
		});
		expect(await service.linkPullRequest(id, FIRST, discount)).toMatchObject({
			error: { kind: 'VersionOutOfDate' }
		});
	});
	it('posts only the matching version and uses the pull request commit', async () => {
		const w = await world({ token: STAND_IN_TOKEN });
		const { service, clone, github } = w;
		await clone.git('checkout', 'origin/discount', '--', 'src/discount.ts');
		const id = created(await open(w, { kind: 'working-tree' }));
		await clone.git('checkout', 'origin/discount', '--', 'src/price.ts');
		value(await service.update(id));
		const second = value(parseRevisionNumber(2));
		expect(await service.linkPullRequest(id, FIRST, discount)).toMatchObject({
			error: { kind: 'VersionOutOfDate' }
		});
		value(await service.linkPullRequest(id, second, discount));
		const draft = value(
			service.saveOverallReview(id, value(service.overallReview(id)).edits, 'Looks good.')
		);
		const shown = {
			comments: [],
			overall: draft.edits,
			resolutions: value(service.draftResolutions(id))
		};
		const post = (version: typeof FIRST) =>
			service.postReview(id, version, shown, { kind: 'comment', draft: false });
		expect(await post(FIRST)).toMatchObject({ error: { kind: 'VersionOutOfDate' } });
		expect(github.reviews(SHOP_OWNER, SHOP_NAME, 7)).toHaveLength(0);
		value(await post(second));
		expect(github.reviews(SHOP_OWNER, SHOP_NAME, 7)).toMatchObject([
			{ commitId: (await w.upstream.snapshot('discount')).commit }
		]);
	});
	it('leaves the Delve alone on a different repository, head, closed pull or duplicate', async () => {
		const w = await world();
		const id = created(await open(w, value(parseSourceSpec('origin/receipt'))));
		const { service } = w;
		const before = value(await service.load(id));
		const other = value(parsePullRequestUrl('https://github.com/other/shop/pull/8'));
		expect(await service.linkPullRequest(id, FIRST, other)).toMatchObject({
			error: { kind: 'NotACloneOf' }
		});
		expect(await service.linkPullRequest(id, FIRST, discount)).toMatchObject({
			error: { reason: 'head' }
		});
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, state: 'closed' });
		expect(await service.linkPullRequest(id, FIRST, discount)).toMatchObject({
			error: { reason: 'closed' }
		});
		const duplicate = created(await open(w, RECEIPT));
		expect(await service.linkPullRequest(id, FIRST, receipt)).toMatchObject({
			error: { reason: 'duplicate' }
		});
		const after = value(await service.load(id));
		expect(after.report).toEqual(before.report);
		expect(after.revision).toEqual(before.revision);
		value(service.closeReport(duplicate));
		expect(value(await service.linkPullRequest(id, FIRST, receipt)).pullRequest?.status).toBe(
			'draft'
		);
	});
	it('refuses a different starting tree even with the exact same final files', async () => {
		const w = await world();
		await w.clone.git('checkout', '--quiet', '-b', 'local', 'origin/receipt');
		await w.clone.git('read-tree', '--reset', '-u', 'origin/discount');
		const id = created(await open(w, { kind: 'staged' }));
		const before = value(await w.service.load(id));
		expect(before.revision.headTree).toBe((await w.upstream.snapshot('discount')).tree);
		expect(await w.service.linkPullRequest(id, FIRST, discount)).toMatchObject({
			error: { reason: 'base' }
		});
		expect(value(await w.service.load(id)).report).toEqual(before.report);
	});
});

describe('a GitHub pull request', () => {
	it('lists a clone’s open pull requests only when asked, and offers them from its remote offline', async () => {
		const w = await world();
		const history = value(await w.service.branches(w.clone.dir, ''));
		expect(history.gitHub).toEqual({
			remote: 'origin',
			repository: { host: 'github.com', owner: 'acme', name: 'shop' }
		});
		expect(w.github.requests).toEqual([]);
		const listed = value(await w.service.pullRequests(w.clone.dir));
		expect(listed.pulls.more).toBe(false);
		expect(
			listed.pulls.pulls.map((p) => [p.number, p.title, login(p), p.head, p.draft, p.fromFork])
		).toEqual([
			[7, 'Add a discount rate', 'octo', 'discount', false, false],
			[8, 'Print a receipt', 'hubot', 'receipt', true, true]
		]);
		expect(w.github.requests.map((r) => r.authorization)).toEqual([undefined]);
	});

	it('lists upstream’s pull requests in a clone of a fork, and opens a pull request of any remote', async () => {
		const w = await world();
		await w.clone.git('remote', 'set-url', 'origin', 'https://github.com/octo/shop.git');
		await w.clone.git('remote', 'add', 'upstream', SHOP_REMOTE);
		expect(value(await w.service.branches(w.clone.dir, '')).gitHub).toEqual({
			remote: 'upstream',
			repository: { host: 'github.com', owner: 'acme', name: 'shop' }
		});
		const listed = value(await w.service.pullRequests(w.clone.dir));
		expect(listed.remote).toBe('upstream');
		expect(listed.pulls.pulls.map((p) => p.number)).toEqual([7, 8]);

		// Named anything else, upstream's pull requests still open; origin's are the ones offered.
		await w.clone.git('remote', 'rename', 'upstream', 'acme');
		expect(value(await w.service.branches(w.clone.dir, '')).gitHub?.remote).toBe('origin');
		created(await open(w));
	});

	it('lists and opens the pull requests of an Enterprise Managed User, whose login has an underscore', async () => {
		const w = await world();
		const owner = 'octocat_acme';
		w.github.addRepository(owner, SHOP_NAME, w.upstream);
		await w.github.setPull(owner, SHOP_NAME, { ...DISCOUNT_PULL, author: 'hubot_acme' });
		await w.clone.git('remote', 'set-url', 'origin', `git@github.com:${owner}/shop.git`);
		expect(value(await w.service.branches(w.clone.dir, '')).gitHub?.repository.owner).toBe(owner);
		const listed = value(await w.service.pullRequests(w.clone.dir));
		expect(listed.pulls.pulls.map((p) => [p.number, login(p)])).toEqual([[7, 'hubot_acme']]);
		const id = created(
			await open(w, value(parseSourceSpec(`https://github.com/${owner}/shop/pull/7`)))
		);
		expect(value(await w.service.load(id)).summary.title).toBe(
			'Pull request #7: “Add a discount rate”'
		);
	});

	it('lists and opens a pull request whose author’s login is odd, or not given', async () => {
		const w = await world();
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, author: 'octo.org\u202E' });
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, {
			...RECEIPT_PULL,
			user: { login: '', id: 1 }
		});
		const listed = value(await w.service.pullRequests(w.clone.dir));
		expect(listed.pulls.pulls.map((p) => [p.number, p.author])).toEqual([
			[7, { kind: 'account', login: 'octo.org\u202E' }],
			[8, { kind: 'unnamed' }]
		]);
		created(await open(w));
	});

	it('is not offered by a repository with no remote on GitHub', async () => {
		const w = await world();
		await w.clone.git('remote', 'set-url', 'origin', 'https://gitlab.com/acme/shop.git');
		expect(value(await w.service.branches(w.clone.dir, '')).gitHub).toBeUndefined();
		const listed = await w.service.pullRequests(w.clone.dir);
		expect(!listed.ok && listed.error.kind).toBe('NotOnGitHub');
		const opened = await w.service.open(w.clone.dir, DISCOUNT);
		expect(!opened.ok && opened.error.kind).toBe('NotACloneOf');
		if (!opened.ok)
			expect(describeReportError(opened.error)).toContain('none of its remotes is on GitHub');
		expect(w.github.requests).toEqual([]);
	});

	it('opens as a Delve of its changes against the merge base, writing nothing to the clone, and resumes', async () => {
		const w = await world();
		const { before, after, result } = await listingsAround([w.clone.dir], () => open(w));
		expect(after).toEqual(before);
		const id = created(result);
		const page = value(await w.service.load(id));
		expect(page.summary.title).toBe('Pull request #7: “Add a discount rate”');
		expect(page.report.source).toMatchObject({ kind: 'github', title: 'Add a discount rate' });
		expect(page.diff.files.map((f) => f.file.path)).toEqual(['src/discount.ts', 'src/price.ts']);
		expect(page.revision.headCommit).toBe((await w.upstream.snapshot('discount')).commit);
		expect(page.revision.baseCommit).toBe((await w.upstream.snapshot('main')).commit);

		const again = await open(
			w,
			value(parseSourceSpec('https://github.com/ACME/Shop/pull/7/files'))
		);
		expect(again).toMatchObject({ kind: 'resumed', update: undefined });
	});

	it('becomes the next version when a commit is pushed, keeping ticks on what did not change', async () => {
		const w = await world();
		const id = created(await open(w));
		value(
			await w.service.markReviewed(id, FIRST, { kind: 'file', path: path('src/discount.ts') }, true)
		);
		// A commit the clone has never seen: only GitHub has it.
		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');

		// A page's check asks GitHub at most every five minutes when signed out.
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
		w.clock.advance(PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS - PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({
			kind: 'changed',
			files: 1,
			pullRequest: 'pushed'
		});
		const updated = value(await w.service.update(id));
		if (updated.kind !== 'updated') throw new Error(updated.kind);
		expect(updated.report.revision).toBe(2);
		expect(updated.summary.filesChanged).toBe(1);
		const page = value(await w.service.load(id));
		expect(page.diff.files.map((f) => f.file.path)).toEqual([
			'src/coupon.ts',
			'src/discount.ts',
			'src/price.ts'
		]);
		expect(page.progress.overall.reviewedUnits).toBe(4);
		expect(updated.summary.reviewedKept).toBe(4);
	});

	it('keeps its sorting and ticks when opened from a second clone, and moves there when the first is gone', async () => {
		const w = await world();
		const second = await cloneShop(w.upstream, join(await tempDirectory(), 'shop'));
		const id = created(await open(w));
		value(await w.service.upsertSections(id, FIRST, [{ id: 'rate', title: 'The rate' }]));
		value(await w.service.assign(id, FIRST, [{ file: 'src/discount.ts', section: 'rate' }]));
		value(
			await w.service.markReviewed(id, FIRST, { kind: 'file', path: path('src/discount.ts') }, true)
		);
		const kept = async (revision: number): Promise<void> => {
			const page = value(await w.service.load(id));
			expect(page.revision.number).toBe(revision);
			expect(page.sections.map((s) => s.id)).toEqual(['rate']);
			expect(page.progress.overall.reviewedUnits).toBe(4);
		};

		// The second clone resumes it, updated through the first, whose store it is in.
		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');
		const resumed = value(await w.service.open(second.dir, DISCOUNT));
		expect(resumed).toMatchObject({ kind: 'resumed', report: { id, revision: 2 } });
		await kept(2);
		expect(value(await w.service.load(id)).summary.repositoryPath).toBe(w.clone.dir);
		w.clock.advance(PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });

		// And the first again.
		await push(w, 'src/coupon.ts', 'export const COUPON = 20;\n', 'A larger coupon');
		expect(await open(w)).toMatchObject({ kind: 'resumed', report: { id, revision: 3 } });
		await kept(3);

		// With the first gone, the second takes over, keeping everything.
		await rm(w.clone.dir, { recursive: true, force: true });
		await push(w, 'src/coupon.ts', 'export const COUPON = 30;\n', 'A larger coupon still');
		expect(value(await w.service.open(second.dir, DISCOUNT))).toMatchObject({
			kind: 'resumed',
			report: { id, revision: 4 }
		});
		await kept(4);
		expect(value(await w.service.load(id)).summary.repositoryPath).toBe(second.dir);
		w.clock.advance(PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
	});

	it('says when only its base changed: it was retargeted', async () => {
		const w = await world();
		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');
		const id = created(await open(w));
		// Its base becomes a branch that has its first commit, so only the coupon is left.
		await w.upstream.git('branch', 'partway', 'discount~1');
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, base: 'partway' });
		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({
			kind: 'changed',
			files: 2,
			pullRequest: 'base'
		});
		expect(value(await w.service.load(id)).summary.pullRequest?.branches).toEqual({
			base: 'partway',
			head: 'discount'
		});
	});

	it('follows a force-push, and running it again counts as asking', async () => {
		const w = await world();
		const id = created(await open(w));
		await w.upstream.git('checkout', '--quiet', 'discount');
		await w.upstream.git('reset', '--quiet', '--hard', 'main');
		await w.upstream.write('src/discount.ts', 'export const RATE = 0.1;\n');
		await w.upstream.commit('Start again');
		await w.upstream.git('checkout', '--quiet', 'main');
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, title: 'A flat rate' });
		const again = await open(w);
		expect(again).toMatchObject({ kind: 'resumed', report: { id, revision: 2 } });
		const page = value(await w.service.load(id));
		expect(page.diff.files.map((f) => f.file.path)).toEqual(['src/discount.ts']);
		expect(page.summary.title).toBe('Pull request #7: “A flat rate”');
	});

	it('reflects GitHub status changes without changing the version or closing the Delve', async () => {
		const w = await world();
		const id = created(await open(w));
		const first = value(await w.service.load(id));
		expect(first.summary.pullRequest?.status).toBe('open');
		for (const status of ['draft', 'open', 'closed', 'merged']) {
			const state = status === 'closed' || status === 'merged' ? status : 'open';
			await w.github.setPull(SHOP_OWNER, SHOP_NAME, {
				...DISCOUNT_PULL,
				state,
				draft: status !== 'open'
			});
			w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
			const checked = value(await w.service.checkForChanges(id));
			expect(checked.kind).toBe(state === 'open' ? 'unchanged' : 'nothing-left');
			const page = value(await w.service.load(id));
			expect(page.summary.pullRequest?.status).toBe(status);
			expect(page.summary.revision).toBe(FIRST);
			expect(page.summary.state.kind).toBe('open');
			expect(value(w.service.frameUnchanged(id, FIRST, first.frame))).toBe(status === 'open');
		}
	});

	it('has nothing left to review once merged or closed, and says so', async () => {
		const w = await world();
		const id = created(await open(w));
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, state: 'merged' });
		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({
			kind: 'nothing-left',
			reason:
				'Nothing is left to review here: pull request #7 has been merged. What you were reading is still shown.',
			next: undefined
		});
		expect(await open(w)).toMatchObject({ kind: 'nothing-to-review', closed: id });

		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...RECEIPT_CLOSED });
		const closed = await open(w, RECEIPT);
		expect(closed).toMatchObject({
			kind: 'nothing-to-review',
			source: 'Pull request #8: “Print a receipt”'
		});
	});

	it('says what to do when GitHub wants a sign-in, refuses one, or has had too many requests', async () => {
		const hidden = await world({ private: true });
		const needed = await hidden.service.open(hidden.clone.dir, DISCOUNT);
		expect(!needed.ok && needed.error.kind).toBe('GitHubSignInNeeded');
		if (!needed.ok) expect(describeReportError(needed.error)).toContain('gh auth login');

		const expired = await world({ private: true, token: 'an-old-token' });
		const refused = await expired.service.pullRequests(expired.clone.dir);
		expect(!refused.ok && refused.error.kind).toBe('GitHubSignInRefused');

		const busy = await world();
		busy.github.refuseWith(429);
		const limited = await busy.service.pullRequests(busy.clone.dir);
		expect(!limited.ok && limited.error).toMatchObject({
			kind: 'GitHubRateLimited',
			signedIn: false
		});

		const missing = await busy.service.open(
			busy.clone.dir,
			value(parseSourceSpec('https://github.com/acme/shop/pull/99'))
		);
		busy.github.refuseWith(undefined);
		expect(!missing.ok && missing.error.kind).toBe('GitHubRateLimited');
		// GitHub said not when to try again, so a minute is left.
		busy.clock.advance(60_000);
		const none = await busy.service.open(
			busy.clone.dir,
			value(parseSourceSpec('https://github.com/acme/shop/pull/99'))
		);
		expect(!none.ok && none.error.kind).toBe('PullRequestNotFound');
	});

	it('names a version by the head commit its download got, when GitHub’s answer lags a push', async () => {
		const w = await world();
		const answered = (await w.upstream.snapshot('discount')).commit;
		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');
		const pushed = (await w.upstream.snapshot('discount')).commit;
		expect(pushed).not.toBe(answered);
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, answeredHead: answered });
		const id = created(await open(w));
		const page = value(await w.service.load(id));
		expect(page.revision.headCommit).toBe(pushed);
		expect(page.diff.files.map((f) => f.file.path)).toContain('src/coupon.ts');

		// Once GitHub's answer names the commit fetched, nothing has changed, and
		// nothing need be downloaded to know it: the branch is gone from the
		// stand-in's git, so a download would fail.
		await w.github.setPull(SHOP_OWNER, SHOP_NAME, { ...DISCOUNT_PULL, answeredHead: pushed });
		await w.upstream.git('update-ref', '-d', 'refs/pull/7/head');
		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
		const asked = w.github.requests.length;
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
		expect(w.github.requests.length).toBe(asked + 1);
	});

	it('asks a page’s checks with the last answer’s tag, once a minute signed in', async () => {
		const w = await world({ token: STAND_IN_TOKEN });
		const id = created(await open(w));
		const asked = w.github.requests.length;
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
		expect(w.github.requests.length).toBe(asked);
		w.clock.advance(PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({ kind: 'unchanged' });
		const [check, ...more] = w.github.requests.slice(asked);
		expect(more).toEqual([]);
		expect(check?.status).toBe(304);
		expect(check?.ifNoneMatch).toMatch(/^W\/"/);

		await push(w, 'src/coupon.ts', 'export const COUPON = 10;\n', 'Add a coupon');
		w.clock.advance(PULL_REQUEST_CHECK_EVERY_MS);
		expect(value(await w.service.checkForChanges(id))).toEqual({
			kind: 'changed',
			files: 1,
			pullRequest: 'pushed'
		});
		expect(w.github.requests.at(-1)?.status).toBe(200);
	});

	it('keeps a refusal for a page’s checks, and asks again for a person unless told to wait', async () => {
		const w = await world();
		const id = created(await open(w));
		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
		w.github.refuseWith(502);
		const count = (): number => w.github.requests.length;
		const failed = await w.service.checkForChanges(id);
		expect(!failed.ok && failed.error.kind).toBe('GitHubAnswerUnreadable');
		const asked = count();
		const again = await w.service.checkForChanges(id);
		expect(!again.ok && again.error.kind).toBe('GitHubAnswerUnreadable');
		expect(count()).toBe(asked);
		// Updating is the person asking, so GitHub is asked again.
		const updated = await w.service.update(id);
		expect(!updated.ok && updated.error.kind).toBe('GitHubAnswerUnreadable');
		expect(count()).toBe(asked + 1);

		// Too many requests: nobody asks again until GitHub said to.
		const resetAt = Math.floor(w.clock.now() / 1000) + 150;
		w.github.refuseWith(429, { resetAt });
		const limited = await w.service.update(id);
		expect(!limited.ok && limited.error).toMatchObject({
			kind: 'GitHubRateLimited',
			waitSeconds: 150
		});
		if (!limited.ok)
			expect(describeReportError(limited.error)).toContain('Try again in 3 minutes.');
		const limitedAt = count();
		w.github.refuseWith(undefined);
		w.clock.advance(90_000);
		const still = await w.service.update(id);
		expect(!still.ok && still.error).toMatchObject({ kind: 'GitHubRateLimited', waitSeconds: 60 });
		if (!still.ok) expect(describeReportError(still.error)).toContain('Try again in a minute.');
		const checked = await w.service.checkForChanges(id);
		expect(!checked.ok && checked.error.kind).toBe('GitHubRateLimited');
		expect(count()).toBe(limitedAt);
		w.clock.advance(60_000);
		expect(value(await w.service.update(id))).toMatchObject({ kind: 'unchanged' });
		expect(count()).toBe(limitedAt + 1);
	});

	it('asks GitHub again at once when the person signs in while told to wait signed out', async () => {
		const w = await world();
		const id = created(await open(w));
		const resetAt = Math.floor(w.clock.now() / 1000) + 3600;
		w.github.refuseWith(429, { resetAt });
		const limited = await w.service.update(id);
		expect(!limited.ok && limited.error).toMatchObject({
			kind: 'GitHubRateLimited',
			signedIn: false
		});
		if (!limited.ok) expect(describeReportError(limited.error)).toContain('gh auth login');
		w.github.refuseWith(undefined);
		const asked = w.github.requests.length;
		const still = await w.service.update(id);
		expect(!still.ok && still.error.kind).toBe('GitHubRateLimited');
		expect(w.github.requests.length).toBe(asked);

		w.signIn.token = STAND_IN_TOKEN;
		expect(value(await w.service.update(id))).toMatchObject({ kind: 'unchanged' });
		expect(w.github.requests.length).toBe(asked + 1);
		value(await w.service.pullRequests(w.clone.dir));
		expect(w.github.requests.length).toBe(asked + 2);

		// Signed out again, the wait GitHub gave this computer still stands.
		w.signIn.token = undefined;
		const out = await w.service.pullRequests(w.clone.dir);
		expect(!out.ok && out.error).toMatchObject({ kind: 'GitHubRateLimited', signedIn: false });
		expect(w.github.requests.length).toBe(asked + 2);
	});

	it('holds back every pull request’s checks, and the list, while GitHub asks to wait', async () => {
		const w = await world();
		const discount = created(await open(w));
		const receipt = created(await open(w, RECEIPT));
		const resetAt = Math.floor(w.clock.now() / 1000) + 600;
		w.github.refuseWith(429, { resetAt });
		const limited = await w.service.update(discount);
		expect(!limited.ok && limited.error.kind).toBe('GitHubRateLimited');
		w.github.refuseWith(undefined);
		const asked = w.github.requests.length;

		w.clock.advance(PULL_REQUEST_CHECK_SIGNED_OUT_EVERY_MS);
		const checked = await w.service.checkForChanges(receipt);
		expect(!checked.ok && checked.error).toMatchObject({
			kind: 'GitHubRateLimited',
			waitSeconds: 300
		});
		const listed = await w.service.pullRequests(w.clone.dir);
		expect(!listed.ok && listed.error.kind).toBe('GitHubRateLimited');
		expect(w.github.requests.length).toBe(asked);

		w.clock.advance(300_000);
		expect(value(await w.service.checkForChanges(receipt))).toEqual({ kind: 'unchanged' });
		value(await w.service.pullRequests(w.clone.dir));
		expect(w.github.requests.length).toBe(asked + 2);
	});

	it('downloads everything it needs into a blobless or a shallow clone’s store', async () => {
		for (const kind of ['blobless', 'shallow'] as const) {
			const { service, clone } = await notBorrowed(kind);
			const { before, after, result } = await listingsAround([clone.dir], async () =>
				value(await service.open(clone.dir, DISCOUNT))
			);
			expect(after).toEqual(before);
			const id = created(result);
			const page = value(await service.load(id));
			expect(page.diff.files.map((f) => f.file.path)).toEqual(['d/c.txt']);
			const lines = value(
				await service.readPart(id, FIRST, 'sections', { kind: 'uncategorised' }, path('d/c.txt'))
			);
			expect(JSON.stringify(lines)).toContain('line 101');
		}
	});

	it('stops a download of its commits that takes too long, by its own limit, and says so', async () => {
		const w = await world({ fetchSeconds: 0 });
		const opened = await w.service.open(w.clone.dir, DISCOUNT);
		expect(!opened.ok && opened.error).toMatchObject({
			kind: 'PullRequestFetchFailed',
			clone: 'borrowed',
			stoppedAfter: 0
		});
		if (!opened.ok) {
			expect(describeReportError(opened.error)).toContain(
				'commits from GitHub was stopped after 0 seconds, unfinished. A large repository can take longer: run "git fetch" in this clone first'
			);
		}
		// A partial or shallow clone is never borrowed, so fetching in it would not help.
		const advice = {
			blobless:
				'This clone is partial, so its history could not be used and all of it was asked of GitHub. In a full clone, made by "git clone" without "--filter", less is left to download',
			shallow:
				'This clone is shallow, so its history could not be used and all of it was asked of GitHub. Run "git fetch --unshallow" in this clone first'
		};
		for (const kind of ['blobless', 'shallow'] as const) {
			const { service, clone } = await notBorrowed(kind, 0);
			const stopped = await service.open(clone.dir, DISCOUNT);
			expect(!stopped.ok && stopped.error).toMatchObject({
				kind: 'PullRequestFetchFailed',
				clone: kind === 'blobless' ? 'partial' : 'shallow',
				stoppedAfter: 0
			});
			if (!stopped.ok) {
				const message = describeReportError(stopped.error);
				expect(message).toContain(advice[kind]);
				expect(message).not.toContain('"git fetch" in this clone');
			}
		}
	});

	it('signs in with the person’s token, and keeps it nowhere', async () => {
		const w = await world({ private: true, token: STAND_IN_TOKEN });
		created(await open(w));
		expect(w.github.requests.every((r) => r.authorization === `Bearer ${STAND_IN_TOKEN}`)).toBe(
			true
		);
		expect(await everything(w.data)).not.toContain(STAND_IN_TOKEN);
	});

	it('writes out what cannot be seen in a folder it names', async () => {
		const w = await world();
		const hidden = await cloneShop(w.upstream, join(await tempDirectory(), 'shop\u200b'));
		await hidden.git('remote', 'set-url', 'origin', 'https://gitlab.com/acme/shop.git');
		const listed = await w.service.pullRequests(hidden.dir);
		if (listed.ok) throw new Error('listed');
		const message = describeReportError(listed.error);
		expect(message).toContain('shop\\u200B has no remote on GitHub');
		expect(message).not.toContain('\u200b');
	});

	it('is opened only from a clone of its repository', async () => {
		const w = await world();
		const other = value(parseSourceSpec('https://github.com/someone/else/pull/1'));
		const opened = await w.service.open(w.clone.dir, other);
		expect(!opened.ok && opened.error.kind).toBe('NotACloneOf');
		if (!opened.ok) {
			expect(describeReportError(opened.error)).toContain(
				'is a clone of acme/shop, not of someone/else'
			);
		}
		expect(w.github.requests).toEqual([]);
	});
});

const RECEIPT_CLOSED = {
	number: 8,
	title: 'Print a receipt',
	state: 'closed',
	author: 'hubot',
	head: 'receipt',
	base: 'main',
	updatedAt: 1_700_000_000
} as const;
