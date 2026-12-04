import { describe, expect, it, onTestFinished } from 'vitest';
import type { AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { agentPath } from '#lib/core/diff/agent-text.ts';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import { ReportService } from '../reports/index.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import {
	backslashBesideUnchanged,
	backslashPaths
} from '../../../../tests/support/diff-fixtures.ts';
import { tempDirectory, useFixture } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp, reportIn, type McpSession } from '../../../../tests/support/mcp-client.ts';

function repoPath(text: string): RepoPath {
	const parsed = parseRepoPath(text);
	if (!parsed.ok) throw new Error(`bad test path ${text}`);
	return parsed.value;
}

/** `a\b.txt`, `a\\b.txt` and `only\one.txt`, as an agent is shown each. */
const one = agentPath(repoPath('a\\b.txt'));
const two = agentPath(repoPath('a\\\\b.txt'));
const alone = agentPath(repoPath('only\\one.txt'));
/** The text between a JSON string's quotes, as an agent may send it. */
const between = (shown: string): string => shown.slice(1, -1);
/** What a JSON string holds, as an agent may send it. */
function held(shown: string): string {
	const value: unknown = JSON.parse(shown);
	if (typeof value !== 'string') throw new Error('a JSON string');
	return value;
}

async function agentOnBackslashes(
	fixture = backslashPaths
): Promise<{ session: McpSession; report: string; dataDirectory: AbsolutePath }> {
	const repo = await useFixture(fixture);
	const dataDirectory = await tempDirectory();
	const daemon = await testDaemon({ dataDirectory });
	const session = await mcpOverHttp({
		origin: daemon.origin,
		token: daemon.mcpToken,
		directory: repo.dir
	});
	onTestFinished(() => session.close());
	const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
	return { session, report, dataDirectory };
}

describe('a path an agent sends that could name two files', () => {
	it('acts only on the file meant, and refuses a path that names two', async () => {
		const { session, report } = await agentOnBackslashes();
		expect(one).toBe('"a\\\\\\\\b.txt"');
		const manifest = await session.call('get_manifest', { report });
		for (const shown of [one, two, alone]) expect(manifest.text).toContain(shown);

		const sections = await session.call('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'files', title: 'Files' }]
		});
		expect(sections.refused).toBe(false);

		// Between its quotes, a\b.txt's form reads as a\\b.txt too: refused, nothing done.
		const ambiguous = await session.call('assign', {
			report,
			version: 1,
			items: [{ file: between(one), section: 'files' }]
		});
		expect(ambiguous.text).toContain(
			`names more than one changed file, read one way and another: ${two} and ${one}.`
		);
		expect(ambiguous.text).toContain('quotes included');
		const untouched = await session.call('get_coverage', { report });
		expect(untouched.text).toContain(one);
		expect(untouched.text).toContain(two);

		// Quoted, and as what the string holds, it names a\b.txt alone.
		const quoted = await session.call('assign', {
			report,
			version: 1,
			items: [
				{ file: one, section: 'files' },
				{ file: held(one), section: 'files' }
			]
		});
		expect(quoted.refused).toBe(false);
		// Between its quotes, a path with no neighbour that reads otherwise is the path.
		const lone = await session.call('assign', {
			report,
			version: 1,
			items: [{ file: between(alone), section: 'files' }]
		});
		expect(lone.refused).toBe(false);
		const sorted = await session.call('get_coverage', { report });
		expect(sorted.text).not.toContain(one);
		expect(sorted.text).not.toContain(alone);
		expect(sorted.text).toContain(two);

		// Reading, too: get_diff and get_file refuse it and read the quoted form.
		const diff = await session.call('get_diff', { report, files: [between(one)] });
		expect(diff.refused).toBe(true);
		expect(diff.text).toContain('names no single changed file');
		const file = await session.call('get_file', { report, path: between(one) });
		expect(file.refused).toBe(true);
		expect(file.text).toContain('names more than one file of the repository');
		expect(file.text).not.toContain('backslash');
		const read = await session.call('get_file', { report, path: one });
		expect(read.text).toContain('one backslash');
		const readAlone = await session.call('get_file', { report, path: between(alone) });
		expect(readAlone.text).toContain('alone');

		// a\\b.txt quoted names it alone; what its string holds is also the text
		// between a\b.txt's quotes, so it is refused, naming both.
		const twoQuoted = await session.call('get_diff', { report, files: [two] });
		expect(twoQuoted.refused).toBe(false);
		expect(twoQuoted.text).toContain('two backslashes');
		expect(twoQuoted.text).not.toContain('one backslash');
		const twoHeld = await session.call('get_diff', { report, files: [held(two)] });
		expect(twoHeld.refused).toBe(true);
		expect(twoHeld.text).toContain(`${two} and ${one}`);

		const notes = await session.call('add_notes', {
			report,
			version: 1,
			notes: [{ label: 'info', file: between(one), lines: '+1', text: 'Says one backslash.' }]
		});
		expect(notes.refused).toBe(true);
		expect(notes.text).toContain('names more than one changed file');
	});

	it('refuses a path that names a changed file one way and a file the diff leaves alone another', async () => {
		const { session, report } = await agentOnBackslashes(backslashBesideUnchanged);
		const manifest = await session.call('get_manifest', { report });
		expect(manifest.text).toContain(one);
		expect(manifest.text).not.toContain(two);
		await session.call('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'files', title: 'Files' }]
		});

		// The escaped form of a\\b.txt, unchanged, is the text between a\b.txt's quotes.
		const meant = held(two);
		expect(meant).toBe(between(one));
		const expected = `names more than one file, read one way and another: ${two} and ${one} (${two} is a file of the repository, not a path get_manifest lists).`;
		const assigned = await session.call('assign', {
			report,
			version: 1,
			items: [{ file: meant, section: 'files' }]
		});
		expect(assigned.refused).toBe(true);
		expect(assigned.text).toContain(expected);
		expect((await session.call('get_coverage', { report })).text).toContain(one);
		const diff = await session.call('get_diff', { report, files: [meant] });
		expect(diff.refused).toBe(true);
		expect(diff.text).toContain(expected);
		const notes = await session.call('add_notes', {
			report,
			version: 1,
			notes: [{ label: 'info', file: meant, lines: '+1', text: 'Says one backslash.' }]
		});
		expect(notes.refused).toBe(true);
		expect(notes.text).toContain(expected);

		const ordered = await session.call('set_reading_order', {
			report,
			version: 1,
			section: 'files',
			steps: [{ file: meant }]
		});
		expect(ordered.refused).toBe(true);
		expect(ordered.text).toContain(expected);
		const referenced = await session.call('upsert_sections', {
			report,
			version: 1,
			sections: [{ id: 'files', references: [{ file: meant, lines: '+1' }] }]
		});
		expect(referenced.refused).toBe(true);
		expect(referenced.text).toContain(expected);

		// Quoted, it names the changed file alone.
		const quoted = await session.call('assign', {
			report,
			version: 1,
			items: [{ file: one, section: 'files' }]
		});
		expect(quoted.refused).toBe(false);
		expect((await session.call('get_coverage', { report })).text).not.toContain(one);
	});

	it('says where the readings of a path are when none is on the side asked, and how to send it', async () => {
		const { session, report, dataDirectory } = await agentOnBackslashes();
		// Between its quotes, only\one.txt's form reads first as only\\one.txt, which
		// is nowhere, and then as only\one.txt, which is on the new side.
		const lone = await session.call('get_file', { report, path: between(alone), side: 'old' });
		expect(lone.refused).toBe(true);
		expect(lone.text).toContain(
			`${alone} is not on the old side (before the change), but it is on the new side (after the change)`
		);
		expect(lone.text).toContain('quotes included');
		expect(lone.text).toContain('"side": "new"');
		const both = await session.call('get_file', { report, path: between(one), side: 'old' });
		expect(both.text).toContain(
			`on the new side (after the change) it names more than one file, read one way and another: ${two} and ${one}.`
		);

		const service = value(
			await ReportService.open({
				dataDirectory,
				ids: sequentialIds(),
				clock: settableClock(value(parseTimestamp(0)))
			})
		);
		onTestFinished(() => {
			service.close();
		});
		const asked = value(
			await service.askAgent(
				value(parseReportId(report)),
				value(parseRevisionNumber(1)),
				{ kind: 'file', path: repoPath('only\\one.txt') },
				'What is this?'
			)
		);
		await session.call('wait_for_requests', { report, timeout: 1 });
		const answered = await session.call('answer_request', {
			request: asked.id,
			body: 'A file alone.',
			references: [{ file: between(alone), side: 'old', lines: '1' }]
		});
		expect(answered.refused).toBe(true);
		expect(answered.text).toContain('is not in the repository on the old side (before the change)');
		expect(answered.text).toContain('quotes included');
	});

	it('says which reading of a path that names two is a folder', async () => {
		const { session, report } = await agentOnBackslashes(backslashBesideUnchanged);
		const file = agentPath(repoPath('x\\\\y'));
		const folder = agentPath(repoPath('x\\y'));
		const read = await session.call('get_file', { report, path: between(folder) });
		expect(read.refused).toBe(true);
		expect(read.text).toContain(
			`names more than one file or folder of the repository, read one way and another: ${file} and ${folder} (a folder).`
		);
		expect((await session.call('get_file', { report, path: folder })).text).toContain('inner.txt');
	});
});
