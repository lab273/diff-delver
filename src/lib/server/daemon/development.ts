/**
 * The daemon context `pnpm dev` uses, made on first use: a report service for
 * the data folder in DIFF_DELVER_DATA_DIRECTORY, or this machine's default, with
 * the real clock and ids. Only for working on the pages; `vite dev` checks the
 * host itself and there is no token.
 */
import { DATA_DIRECTORY_VARIABLE } from '#lib/core/cli/command-line.ts';
import { parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { agentActivity } from '#lib/core/daemon/agent-activity.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import { ReportService, describeReportError, randomIds, systemClock } from '../reports/index.ts';
import { machineDataDirectory } from '../store/index.ts';
import { randomEntryCode } from '../system.ts';
import { buildIdentity, codeVersion } from '../version.ts';
import type { DaemonContext } from './context.ts';
import { daemonLog } from './daemon-log.ts';
import { agentSetupOf } from './daemon.ts';

let made: Promise<DaemonContext> | undefined;

async function make(): Promise<DaemonContext> {
	const given = process.env[DATA_DIRECTORY_VARIABLE];
	const parsed = given === undefined ? undefined : parseAbsolutePath(given);
	const machine = machineDataDirectory();
	const dataDirectory = parsed?.ok === true ? parsed.value : machine.ok ? machine.value : undefined;
	if (dataDirectory === undefined) throw new Error(`Set ${DATA_DIRECTORY_VARIABLE} to a folder.`);
	const service = await ReportService.open({ dataDirectory, clock: systemClock, ids: randomIds });
	if (!service.ok) throw new Error(describeReportError(service.error));
	return {
		reach: 'machine',
		service: service.value,
		isReviewBrowser: () => true,
		isCommand: () => true,
		clock: systemClock,
		log: daemonLog(systemClock),
		version: codeVersion(),
		build: buildIdentity(),
		instance: undefined,
		// `vite dev` serves no /mcp, so no agent is ever heard from here.
		agentSetup: agentSetupOf({
			dataDirectory,
			version: codeVersion(),
			machine: { defaultDataDirectory: machine.ok ? machine.value : undefined }
		}),
		agents: agentActivity(systemClock),
		// `pnpm dev` has no gate, so the code lets nothing in that was not let in already.
		entryCode: randomEntryCode,
		openForReview: () => Promise.resolve('no-browser'),
		// `pnpm dev` runs no release, and never asks for one.
		releases: { newer: () => undefined },
		// `pnpm dev` is never served on the tailnet.
		tailnet: {
			state: () => ({ kind: 'off' }),
			turnOn: () =>
				Promise.resolve({
					kind: 'refused',
					reason: reviewerMessage('pnpm dev is never served on your tailnet.'),
					stillOn: false
				}),
			turnOff: () => Promise.resolve({ kind: 'off', wasOn: false })
		},
		requestStop: () => undefined
	};
}

export function developmentDaemon(): Promise<DaemonContext> {
	made ??= make();
	return made;
}
