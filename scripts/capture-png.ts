/** A known baseline can confirm the first frame. Otherwise two successive
 * frames must agree, including when creating or checking repeat captures. */
import { samePngPixels } from './png-pixels.ts';

const MAX_SHOTS = 10;

export async function capturePng(
	shoot: () => Promise<Buffer>,
	baseline: Buffer | undefined,
	recaptured: (count: number, milliseconds: number) => void
): Promise<Buffer> {
	let previous = await shoot();
	if (baseline !== undefined && samePngPixels(baseline, previous)) return previous;

	const start = performance.now();
	for (let n = 1; n < MAX_SHOTS; n += 1) {
		const next = await shoot();
		const stable = samePngPixels(previous, next);
		if (stable || n === MAX_SHOTS - 1) recaptured(n, Math.round(performance.now() - start));
		if (stable) return next;
		previous = next;
	}
	throw new Error(
		`The screen kept changing across ${String(MAX_SHOTS)} screenshots. Something on it moves ` +
			'or keeps loading; stop it, or wait in the journey for what it is waiting on.'
	);
}
