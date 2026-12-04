import { describe, expect, it, onTestFinished } from 'vitest';
import { agentPath } from '#lib/core/diff/agent-text.ts';
import { parseRepoPath, type RepoPath } from '#lib/core/repo-path.tiny.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import {
	backslashBesideUnchanged,
	backslashPaths
} from '../../../../tests/support/diff-fixtures.ts';
import { useFixture } from '../../../../tests/support/fixture-repos.ts';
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
): Promise<{ session: McpSession; report: string }> {
	const repo = await useFixture(fixture);
	const daemon = await testDaemon();
	const session = await mcpOverHttp({
		origin: daemon.origin,
		token: daemon.mcpToken,
		directory: repo.dir
	});
	onTestFinished(() => session.close());
	const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
	return { session, report };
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
		const expected = `names more than one file, read one way and another: ${two} and ${one} (${two} is a file of the repository the diff does not change).`;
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
});
