import { describe, expect, it, onTestFinished } from 'vitest';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import { describeDiffTooLarge } from '#lib/core/diff/diff-too-large.ts';
import { clientOf, testDaemon } from '../../../../tests/support/daemons.ts';
import { emptyRepo } from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp } from '../../../../tests/support/mcp-client.ts';

/** Small enough that a few hundred lines pass it, and a few lines do not. */
const LIMIT = byteSize(2048);

function byteSize(size: number): ByteSize {
	const parsed = parseByteSize(size);
	if (!parsed.ok) throw new Error(`Not a byte size: ${String(size)}`);
	return parsed.value;
}

const message = describeDiffTooLarge({ kind: 'DiffTooLarge', limit: LIMIT, read: LIMIT });

function lines(count: number): string {
	return Array.from({ length: count }, (_, i) => `line ${String(i + 1)}\n`).join('');
}

/** A repository with one commit, and uncommitted changes to it of `count` lines. */
async function changedBy(count: number) {
	const repo = await emptyRepo();
	await repo.write('notes.txt', 'start\n');
	await repo.commit('Start');
	await repo.write('notes.txt', `start\n${lines(count)}`);
	return repo;
}

describe('a diff past the most diff delver reads', () => {
	it('is refused when opened, with what happened and what to do, and nothing is made', async () => {
		const repo = await changedBy(400);
		const daemon = await testDaemon({ mostDiffBytes: LIMIT });
		const client = clientOf(daemon);
		const opened = await client.open({ directory: repo.dir, source: 'working-tree' });
		expect(opened).toEqual({
			ok: false,
			error: { kind: 'refused', status: 422, reason: 'DiffTooLarge', message }
		});
		expect(value(await client.listDiffs()).diffs).toEqual([]);
	});

	it('refuses an update past it, keeping the Delve as it was', async () => {
		const repo = await changedBy(3);
		const daemon = await testDaemon({ mostDiffBytes: LIMIT });
		const client = clientOf(daemon);
		const first = value(await client.open({ directory: repo.dir, source: 'working-tree' }));
		if (first.kind !== 'opened') throw new Error('Nothing to review.');
		await repo.write('notes.txt', `start\n${lines(400)}`);
		const again = await client.open({ directory: repo.dir, source: 'working-tree' });
		expect(again.ok ? again.value : again.error).toMatchObject({
			kind: 'refused',
			reason: 'DiffTooLarge',
			message
		});
		const listed = value(await client.listDiffs()).diffs;
		expect(listed.map((d) => (d.kind === 'diff' ? [d.id, d.sizeText] : d.kind))).toEqual([
			[first.diff.id, first.diff.sizeText]
		]);
	});

	it('is said to an agent that asks for it, with a smaller source to ask for', async () => {
		const repo = await changedBy(400);
		const daemon = await testDaemon({ mostDiffBytes: LIMIT });
		const agent = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => agent.close());
		const answer = await agent.call('create_report', { source: 'working-tree' });
		expect(answer.refused).toBe(true);
		expect(answer.text).toBe(
			`${message} No report was made or changed. Call create_report with a smaller "source" instead, such as one commit ("abc1234") or a short range of commits ("abc1234..def5678"), or ask the person which part to review.`
		);
	});
});
