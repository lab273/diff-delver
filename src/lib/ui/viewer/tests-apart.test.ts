/**
 * Tests with their section or apart (DESIGN 4.4) as the page holds them,
 * against a real daemon through the typed client: the frame of each view, and
 * what putting tests apart, and back, keeps of the parts read.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import type { ViewName } from '#lib/api/schemas.ts';
import { groupKeyId } from '#lib/core/group-key-id.tiny.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { DEFAULT_SETTINGS } from '#lib/core/settings.ts';
import { clientOf, testDaemon } from '../../../../tests/support/daemons.ts';
import { defineFixture, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp, reportIn } from '../../../../tests/support/mcp-client.ts';
import { Viewer } from './viewer.svelte.ts';
import type { PartState } from './part-state.ts';
import { pageNow } from './said.ts';

const tested = defineFixture('viewer-tests-apart', async (repo) => {
	await repo.write('readme.md', 'Nothing.\n');
	await repo.commit('base');
	await repo.write('a.test.ts', 'look in a test\n');
	await repo.write('b.ts', 'look in code\n');
	await repo.write('in-file.rs', 'fn code() {}\nfn look_in_a_test() {}\n');
	await repo.write('only.test.ts', 'look, alone\n');
});

/** The fixture, and, when `sorted`, its tests with their sections, one holding nothing else. */
async function opened(sorted: boolean) {
	const repo = await useFixture(tested);
	const daemon = await testDaemon();
	const session = await mcpOverHttp({
		origin: daemon.origin,
		token: daemon.mcpToken,
		directory: repo.dir
	});
	onTestFinished(() => session.close());
	const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
	if (sorted) {
		const sections = await session.call('upsert_sections', {
			report,
			version: 1,
			sections: [
				{ id: 'code', title: 'The code', summary: 'Code.', look_for: 'A trap.' },
				{ id: 'alone', title: 'A test alone', summary: 'Only a test.' }
			]
		});
		expect(sections.refused).toBe(false);
		const assigned = await session.call('assign', {
			report,
			version: 1,
			items: [
				{ file: 'a.test.ts', section: 'code' },
				{ file: 'b.ts', section: 'code' },
				{ file: 'in-file.rs', section: 'code' },
				{ file: 'in-file.rs', lines: '+2', section: 'code', role: 'test' },
				{ file: 'only.test.ts', section: 'alone' }
			]
		});
		expect(assigned.refused).toBe(false);
	}
	const client = clientOf(daemon);
	const id = value(parseReportId(report));
	const show = async (view: ViewName, previous?: Viewer): Promise<Viewer> =>
		new Viewer(
			{ sentAt: pageNow(), frame: value(await client.loadDiff(id, view)) },
			false,
			DEFAULT_SETTINGS,
			client,
			undefined,
			previous
		);
	return { client, id, show };
}

function part(viewer: Viewer, group: string, path: string): PartState {
	const found = viewer.parts.find(
		(p) => p.part.path === path && groupKeyId(p.part.group) === group
	);
	if (found === undefined) throw new Error(`No ${path} in ${group}`);
	return found;
}

describe('tests with their section or apart', () => {
	it('gives the agent’s writing to one group, and the search the frame’s order', async () => {
		const { show } = await opened(true);
		const apart = await show('tests-separate');
		expect(
			apart.groups.map((g) => [g.id, g.name, g.summary, g.lookFor, g.section, g.count])
		).toEqual([
			['section:code', 'The code', 'Code.', 'A trap.', 'code', 2],
			['tests:code', 'Tests: The code', null, null, undefined, 2],
			['tests:alone', 'Tests: A test alone', 'Only a test.', null, 'alone', 1]
		]);
		expect(apart.hasTests).toBe(true);
		expect(apart.summariesLeft).toEqual({ overview: false, summaries: 2, declarations: 0 });
		// Moving on from the tests of a section shown elsewhere reads nothing of it.
		const tests = apart.groups.findIndex((g) => g.id === 'tests:code');
		apart.atSummary = { kind: 'summary', group: tests };
		apart.moveOnFromSummary();
		expect(apart.summariesLeft.summaries).toBe(2);
		apart.atSummary = { kind: 'summary', group: tests + 1 };
		apart.moveOnFromSummary();
		expect(apart.summariesLeft.summaries).toBe(1);

		apart.search.text = 'look';
		await apart.search.search();
		expect(apart.search.totals).toEqual({ matches: 4, files: 4 });
		const steps: string[] = [];
		for (let n = 0; n < 4; n += 1) {
			const at = (await apart.search.step(true))?.at;
			const found = at === undefined ? undefined : apart.parts[at]?.part;
			steps.push(found === undefined ? '' : `${groupKeyId(found.group)} ${found.path}`);
		}
		expect(steps).toEqual([
			'section:code b.ts',
			// Shown muted in the code's part, and found only in its own place.
			'tests:code a.test.ts',
			'tests:code in-file.rs',
			'tests:alone only.test.ts'
		]);
	});

	it('lists and searches what is not sorted with the files that are all tests last', async () => {
		const { show } = await opened(false);
		const paths = (viewer: Viewer): string[] => viewer.parts.map((p) => p.part.path);
		expect(paths(await show('sections'))).toEqual([
			'a.test.ts',
			'b.ts',
			'in-file.rs',
			'only.test.ts'
		]);
		const apart = await show('tests-separate');
		expect(paths(apart)).toEqual(['b.ts', 'in-file.rs', 'a.test.ts', 'only.test.ts']);
		expect(apart.parts.map((p) => p.part.tests)).toEqual([null, null, 'test', 'test']);
		apart.search.text = 'look';
		await apart.search.search();
		const first = await apart.search.step(true);
		expect(first?.at).toBe(0);
	});

	it('keeps what is open, fetched and read, and the part the reader is on', async () => {
		const { show } = await opened(true);
		const together = await show('sections');
		const alone = part(together, 'section:alone', 'only.test.ts');
		const code = part(together, 'section:code', 'b.ts');
		const mixed = part(together, 'section:code', 'in-file.rs');
		for (const state of [alone, code, mixed]) await together.load(state.index);
		await together.colour(code.index);
		code.open = false;
		part(together, 'section:code', 'a.test.ts').open = false;
		together.current = alone.index;
		together.atSummary = {
			kind: 'summary',
			group: together.groups.findIndex((g) => g.id === 'section:alone')
		};

		const apart = await show('tests-separate', together);
		// The same lines, in another group; those of a file now in two parts are fetched again.
		expect(part(apart, 'tests:alone', 'only.test.ts').lines).toBe(alone.lines);
		expect(part(apart, 'section:code', 'b.ts').lines).toBe(code.lines);
		expect(part(apart, 'section:code', 'b.ts').colours.new.size).toBeGreaterThan(0);
		expect(part(apart, 'section:code', 'in-file.rs').lines.kind).toBe('waiting');
		expect(part(apart, 'section:code', 'b.ts').open).toBe(false);
		expect(part(apart, 'tests:code', 'a.test.ts').open).toBe(false);
		expect(part(apart, 'section:code', 'in-file.rs').open).toBe(true);
		expect(part(apart, 'tests:code', 'in-file.rs').open).toBe(true);
		expect(apart.current).toBe(part(apart, 'tests:alone', 'only.test.ts').index);
		// The summary the reader was on is shown with the tests now.
		const summary = apart.atSummary;
		expect(summary?.kind === 'summary' ? apart.groups[summary.group]?.id : undefined).toBe(
			'tests:alone'
		);

		// Ticked apart, the part made of both is partly reviewed, and open, when together again.
		const tests = part(apart, 'tests:code', 'in-file.rs');
		await apart.tick({ kind: 'part', at: tests.index }, true);
		expect(tests.open).toBe(false);
		const back = await show('sections', apart);
		const joined = part(back, 'section:code', 'in-file.rs');
		expect([joined.part.tally.units, joined.part.tally.reviewed, joined.open]).toEqual([
			2,
			1,
			true
		]);
		expect(part(back, 'section:alone', 'only.test.ts').lines).toBe(alone.lines);
		expect(back.nearestPart(tests)).toBe(joined.index);
	});
});
