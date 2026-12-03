import { describe, expect, it } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import type { ReportId } from '#lib/core/report-id.tiny.ts';
import { ok } from '#lib/core/result.ts';
import { parseGitSourceSpec } from '#lib/core/sources/git-source-spec.ts';
import { emptyRepo, tempDirectory } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { at } from '../../../../tests/support/report-rows.ts';
import { reviewer } from '../../../../tests/support/reviewer-git.ts';
import { Database } from '../db/index.ts';
import { ReportService, type OpenOutcome } from './index.ts';

function opened(outcome: OpenOutcome): { readonly id: ReportId; readonly title: string } {
	if (outcome.kind !== 'created' && outcome.kind !== 'resumed') {
		throw new Error(`expected a report, got ${outcome.kind}`);
	}
	return { id: outcome.report.id, title: outcome.report.title };
}

describe('a Delve of one commit', () => {
	it('is titled by the commit its version shows, kept, and read again when its name moves on', async () => {
		const repo = await emptyRepo();
		const commit = async (file: string, subject: string): Promise<string> => {
			await repo.write(file, `${subject}\n`);
			return (await repo.commit(subject)).commit;
		};
		await commit('a.txt', 'Start the shop');
		const prices = await commit('b.txt', 'Add prices');
		const total = await commit('c.txt', 'Show the total');
		const who = await reviewer();
		const data = await tempDirectory();
		const clock = settableClock(at(1_700_000_000_000));
		const start = async () =>
			value(
				await ReportService.open({
					dataDirectory: data,
					clock,
					ids: sequentialIds(),
					repository: { gitEnv: who.gitEnv }
				})
			);
		const open = async (service: ReportService, text: string) =>
			opened(value(await service.open(repo.dir, value(parseGitSourceSpec(text)))));
		const short = (id: string) => id.slice(0, 7);
		const listed = (service: ReportService) =>
			value(service.list()).map((r) => (r.kind === 'report' ? r.title : 'damaged'));

		let service = await start();
		const back = await open(service, 'HEAD~1');
		const last = await open(service, 'HEAD');
		const pinned = await open(service, prices);
		expect([back.title, last.title, pinned.title]).toEqual([
			`Commit ${short(prices)}: “Add prices”`,
			`Commit ${short(total)}: “Show the total”`,
			`Commit ${short(prices)}: “Add prices”`
		]);
		expect(listed(service)).toEqual([back.title, last.title, pinned.title]);
		expect(value(service.summary(back.id)).title).toBe(back.title);

		// The branch moves on: HEAD~1 now means "Show the total", and its update says so.
		const code = await commit('d.txt', 'Say which code was used');
		const updated = value(await service.update(back.id));
		expect(updated.kind).toBe('updated');
		expect(updated.report.title).toBe(`Commit ${short(total)}: “Show the total”`);
		expect(
			opened(value(await service.open(repo.dir, value(parseGitSourceSpec('HEAD'))))).title
		).toBe(`Commit ${short(code)}: “Say which code was used”`);
		// Kept: a load reads no repository, and still names the commit.
		service.close();
		service = await start();
		expect(listed(service)).toEqual([
			`Commit ${short(total)}: “Show the total”`,
			`Commit ${short(code)}: “Say which code was used”`,
			`Commit ${short(prices)}: “Add prices”`
		]);

		// Opened by an earlier diff delver, which kept nothing for one commit.
		service.close();
		const db = value(await Database.open(data, clock));
		value(
			db.write((q) => {
				q.run('DELETE FROM commit_runs');
				return ok(undefined);
			})
		);
		db.close();
		service = await start();
		// Until it is next opened or updated, the words it was opened with.
		expect(listed(service)).toEqual([
			'Commit HEAD~1',
			'The last commit',
			`Commit ${short(prices)}`
		]);
		const resumed = await open(service, 'HEAD~1');
		expect(resumed.title).toBe(`Commit ${short(total)}: “Show the total”`);
		value(await service.update(last.id));
		expect((await open(service, prices)).title).toBe(`Commit ${short(prices)}: “Add prices”`);
		expect(listed(service)).toEqual([
			`Commit ${short(total)}: “Show the total”`,
			`Commit ${short(code)}: “Say which code was used”`,
			`Commit ${short(prices)}: “Add prices”`
		]);
		service.close();
	});
});
