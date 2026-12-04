/**
 * `add_notes` (DESIGN 5, 7.1) as an agent meets it, over the daemon's `/mcp`,
 * with what was stored read back through a report service of its own on the
 * same data folder: notes are added and checked, refused on a version that
 * has moved on, replaced on a sort sent again, and, promoted, become one of
 * the reviewer's comments, while one not promoted never reaches the review;
 * an update carries those whose lines did not change, as the reviewer left them.
 */
import { describe, expect, it, onTestFinished } from 'vitest';
import { settableClock } from '#lib/core/clock.ts';
import { sequentialIds } from '#lib/core/ids.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import { testDaemon } from '../../../../tests/support/daemons.ts';
import {
	defineFixture,
	tempDirectory,
	useFixture
} from '../../../../tests/support/fixture-repos.ts';
import { value } from '../../../../tests/support/git-source-helpers.ts';
import { mcpOverHttp, reportIn } from '../../../../tests/support/mcp-client.ts';
import { buildShop } from '../../../../tests/support/scripted-categorisation.ts';
import { ReportService } from '../reports/index.ts';

const shop = defineFixture('agent-notes-shop', buildShop);

describe('agent notes, through the MCP server', () => {
	it('adds notes on lines, refuses an old version, replaces them, and keeps them out of the review', async () => {
		const repo = await useFixture(shop);
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory });
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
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
		const id = value(parseReportId(report));
		const one = value(parseRevisionNumber(1));

		const wrong = await session.call('add_notes', {
			report,
			version: 1,
			notes: [
				{ label: 'risk', file: 'src/pricing.ts', lines: '+2', text: 'Rounds up.' },
				{ label: 'bug', file: 'src/pricing.ts', lines: '+2', text: 'Not a label.' }
			]
		});
		expect(wrong.refused).toBe(true);
		expect(wrong.text).toMatch(/label/);
		const twoRanges = await session.call('add_notes', {
			report,
			version: 1,
			notes: [{ label: 'risk', file: 'src/pricing.ts', lines: '+2,+14', text: 'Two places.' }]
		});
		expect(twoRanges.refused).toBe(true);
		expect(twoRanges.text).toContain(
			'No notes were added; nothing in this call was applied:\n- Note 0: "lines" must be one range on one side'
		);

		const notes = [
			{
				label: 'possible bug',
				file: 'src/pricing.ts',
				lines: '+1..+3',
				text: 'Rounds **up** to 5 cents: is that meant for refunds too?'
			},
			{ label: 'info', file: 'src/cart.ts', lines: '+4', text: 'Every total now rounds.' }
		];
		const added = await session.call('add_notes', { report, version: 1, notes });
		expect(added.refused).toBe(false);
		expect(added.text).toMatch(/^Report r_\w+: .*, version 1\.\nAdded 2 notes\./);
		const again = await session.call('add_notes', { report, version: 1, notes });
		expect(again.text).toContain('Added no notes. 2 notes were on version 1 already');

		const stored = value(await service.load(id)).notes;
		expect(
			stored.map((n) => [n.label, n.anchor.path, n.anchor.side, n.anchor.first, n.anchor.last])
		).toEqual([
			['possible bug', 'src/pricing.ts', 'new', 2, 2],
			['info', 'src/cart.ts', 'new', 4, 4]
		]);
		const [bug, info] = stored;
		if (bug === undefined || info === undefined) throw new Error('missing notes');

		// The reviewer dismisses one and promotes the other; a sort sent again replaces neither.
		value(service.setNoteState(id, one, info.id, 'dismissed'));
		const promoted = value(await service.promoteNote(id, one, bug.id));
		expect(promoted.comment?.body).toBe(
			'From an agent note (possible bug):\n> Rounds **up** to 5 cents: is that meant for refunds too?'
		);
		const replaced = await session.call('add_notes', {
			report,
			version: 1,
			replace: true,
			notes: [
				{ label: 'question', file: 'src/pricing.ts', lines: '+14..+15', text: 'Is 0 allowed?' }
			]
		});
		expect(replaced.text).toContain('Added 1 note.');
		expect(replaced.text).toContain(
			'Version 1 holds 3 notes now; the person has dismissed or promoted 2 of them.'
		);
		expect(value(await service.load(id)).notes.map((n) => [n.label, n.state])).toEqual([
			['possible bug', 'promoted'],
			['info', 'dismissed'],
			['question', 'waiting']
		]);

		// What would be handed over holds the promoted comment and nothing of the other notes.
		const preview = value(await service.previewReview(id, one));
		expect(preview.text).toContain('From an agent note (possible bug)');
		expect(preview.text).not.toContain('Every total now rounds');
		expect(preview.text).not.toContain('Is 0 allowed');

		await repo.write('src/cart.ts', 'export const cart = [];\n');
		await session.call('create_report', { source: 'working-tree' });
		const late = await session.call('add_notes', { report, version: 1, notes });
		expect(late.refused).toBe(true);
		expect(late.text).toMatch(/^The diff changed since you read it: you sent "version": 1/);
		// The new version has the notes whose lines did not change, as the reviewer left them,
		// and not the one on cart.ts, which was rewritten: that one stays with version 1.
		const updated = value(await service.load(id));
		const placed = (n: (typeof updated.notes)[number]) => [
			n.label,
			n.state,
			n.anchor.path,
			n.anchor.side,
			n.anchor.first,
			n.anchor.last,
			n.version
		];
		expect(updated.notes.map(placed)).toEqual([
			['possible bug', 'promoted', 'src/pricing.ts', 'new', 2, 2, 2],
			['question', 'waiting', 'src/pricing.ts', 'new', 14, 15, 2]
		]);
		expect(updated.earlierNotes).toBeUndefined();
		expect(value(await service.load(id, one)).notes.map((n) => n.state)).toEqual([
			'promoted',
			'dismissed',
			'waiting'
		]);

		// Dismissed on version 2, a note is carried dismissed to version 3, and stays so when the
		// agent writes it again or replaces its notes.
		const question = updated.notes[1];
		if (question === undefined) throw new Error('missing note');
		const two = value(parseRevisionNumber(2));
		value(service.setNoteState(id, two, question.id, 'dismissed'));
		await repo.write('src/extra.ts', 'export const extra = 1;\n');
		await session.call('create_report', { source: 'working-tree' });
		const third = value(await service.load(id));
		expect(third.notes.map(placed)).toEqual([
			['possible bug', 'promoted', 'src/pricing.ts', 'new', 2, 2, 3],
			['question', 'dismissed', 'src/pricing.ts', 'new', 14, 15, 3]
		]);
		const resent = await session.call('add_notes', {
			report,
			version: 3,
			notes: [
				{ label: 'question', file: 'src/pricing.ts', lines: '+14..+15', text: 'Is 0 allowed?' }
			]
		});
		expect(resent.text).toContain('Added no notes. 1 note was on version 3 already');
		const emptied = await session.call('add_notes', {
			report,
			version: 3,
			replace: true,
			notes: []
		});
		expect(emptied.text).toContain(
			'Version 3 holds 2 notes now; the person has dismissed or promoted 2 of them.'
		);
		expect(value(await service.load(id)).notes.map((n) => n.state)).toEqual([
			'promoted',
			'dismissed'
		]);
	});

	it('says how many notes an earlier version holds that an update left behind, in their latest state', async () => {
		const repo = await useFixture(shop);
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory });
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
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
		const id = value(parseReportId(report));
		await session.call('add_notes', {
			report,
			version: 1,
			notes: [
				{ label: 'risk', file: 'src/pricing.ts', lines: '+2', text: 'Rounds up.' },
				{ label: 'info', file: 'src/cart.ts', lines: '+4', text: 'Every total now rounds.' }
			]
		});

		// cart.ts is rewritten: its note stays on version 1, and version 2, which holds the
		// other, says so.
		await repo.write('src/cart.ts', 'export const cart = [];\n');
		await session.call('create_report', { source: 'working-tree' });
		const two = value(await service.load(id));
		expect(two.notes.map((n) => [n.anchor.path, n.state])).toEqual([['src/pricing.ts', 'waiting']]);
		expect(two.earlierNotes).toEqual({ version: 1, waiting: 1 });

		// Dismissed on version 2 and then left behind too, the pricing note is not counted:
		// the reviewer's latest word on it was to dismiss it. Nor is version 1's, which
		// version 2 already said: it is said once, on the version its update made.
		const [carried] = two.notes;
		if (carried === undefined) throw new Error('missing note');
		value(service.setNoteState(id, value(parseRevisionNumber(2)), carried.id, 'dismissed'));
		await repo.write('src/pricing.ts', 'export const price = 1;\n');
		await session.call('create_report', { source: 'working-tree' });
		const three = value(await service.load(id));
		expect(three.notes).toEqual([]);
		expect(three.earlierNotes).toBeUndefined();
	});

	it('holds at most 100 notes waiting on a version, not counting those the reviewer acted on', async () => {
		const repo = await useFixture(shop);
		const dataDirectory = await tempDirectory();
		const daemon = await testDaemon({ dataDirectory });
		const session = await mcpOverHttp({
			origin: daemon.origin,
			token: daemon.mcpToken,
			directory: repo.dir
		});
		onTestFinished(() => session.close());
		const report = reportIn(await session.call('create_report', { source: 'working-tree' }));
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
		const id = value(parseReportId(report));
		const notes = (from: number, count: number) =>
			Array.from({ length: count }, (_, i) => ({
				label: 'info',
				file: 'src/pricing.ts',
				lines: '+2',
				text: `Point ${String(from + i)}.`
			}));
		for (const from of [0, 50]) {
			const added = await session.call('add_notes', { report, version: 1, notes: notes(from, 50) });
			expect(added.refused).toBe(false);
		}
		const full = await session.call('add_notes', { report, version: 1, notes: notes(100, 1) });
		expect(full.refused).toBe(true);
		expect(full.text).toContain(
			'This would leave 101 notes waiting on this version, and a version holds at most 100 waiting'
		);

		// One dismissed no longer counts, so one more fits.
		const [first] = value(await service.load(id)).notes;
		if (first === undefined) throw new Error('missing note');
		value(service.setNoteState(id, value(parseRevisionNumber(1)), first.id, 'dismissed'));
		const more = await session.call('add_notes', { report, version: 1, notes: notes(100, 1) });
		expect(more.refused).toBe(false);
		expect(more.text).toContain('Version 1 holds 101 notes now');
	});
});
