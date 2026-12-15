/**
 * Playwright global setup: makes the run's folder for the journeys' repositories
 * and daemons (tests/support/journey-world.ts), removed when the run ends;
 * prepares the journey browser's one system font, says
 * loudly when the run rewrites the committed screenshots instead of checking
 * them, and says once, in one line, when this machine is not the reference
 * platform and so the screenshots are not compared.
 */
import { mkdtemp, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { screenshotMode, UPDATE_MODE_NOTICE } from '../../scripts/journey-screenshots.ts';
import { COMPARES_SCREENSHOTS } from './journey.ts';
import { prepareJourneyFonts } from './journey-fonts.ts';
import { JOURNEY_ROOT_VARIABLE } from './journey-world.ts';

export default async function setup(): Promise<() => Promise<void>> {
	const root = await mkdtemp(join(await realpath(tmpdir()), 'diff-delver-journeys-'));
	process.env[JOURNEY_ROOT_VARIABLE] = root;
	prepareJourneyFonts();
	if (screenshotMode(process.env) === 'update') console.log(UPDATE_MODE_NOTICE);
	if (!COMPARES_SCREENSHOTS) {
		console.log(
			`Notice: journey screenshots are compared only on Linux, the reference platform; this is ` +
				`${process.platform}, so every other check runs but the image comparison is skipped.`
		);
	}
	return () => rm(root, { recursive: true, force: true });
}
