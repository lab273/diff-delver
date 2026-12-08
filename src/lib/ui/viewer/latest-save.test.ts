/**
 * Saving the latest choice sends one value at a time, skips the choices made
 * while a save was under way but the last, and says which answer is the latest.
 */
import { describe, expect, it } from 'vitest';
import { LatestSave } from './latest-save.ts';

/** Saves the test answers one at a time, and what the saving was told. */
function world() {
	const sent: { value: string; answer: (ok: boolean) => Promise<void> }[] = [];
	const busy: boolean[] = [];
	const answered: { value: string; ok: boolean; latest: boolean }[] = [];
	const saving = new LatestSave<string, boolean>({
		send: (value) =>
			new Promise((resolve) => {
				sent.push({
					value,
					answer: async (ok) => {
						resolve(ok);
						// Lets the answer's handler run.
						await Promise.resolve();
						await Promise.resolve();
					}
				});
			}),
		busy: (now) => busy.push(now),
		answered: (value, ok, latest) => answered.push({ value, ok, latest })
	});
	return { saving, sent, busy, answered };
}

describe('saving the latest choice', () => {
	it('sends a choice at once when nothing is being saved', async () => {
		const { saving, sent, busy, answered } = world();
		saving.save('a');
		expect(sent.map((s) => s.value)).toEqual(['a']);
		expect(busy).toEqual([true]);
		await sent[0]?.answer(true);
		expect(busy).toEqual([true, false]);
		expect(answered).toEqual([{ value: 'a', ok: true, latest: true }]);
	});

	it('sends only the last of the choices made while a save is under way', async () => {
		const { saving, sent, answered, busy } = world();
		saving.save('a');
		saving.save('b');
		saving.save('c');
		expect(sent.map((s) => s.value)).toEqual(['a']);
		await sent[0]?.answer(false);
		// The first answer is no longer the latest: another choice was waiting.
		expect(answered).toEqual([{ value: 'a', ok: false, latest: false }]);
		expect(sent.map((s) => s.value)).toEqual(['a', 'c']);
		await sent[1]?.answer(false);
		expect(answered.at(-1)).toEqual({ value: 'c', ok: false, latest: true });
		expect(busy).toEqual([true, false, true, false]);
		expect(sent).toHaveLength(2);
	});

	it('starts again for a choice made after the last save was answered', async () => {
		const { saving, sent } = world();
		saving.save('a');
		await sent[0]?.answer(true);
		saving.save('b');
		expect(sent.map((s) => s.value)).toEqual(['a', 'b']);
	});
});
