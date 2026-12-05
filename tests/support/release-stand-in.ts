/**
 * A stand-in for GitHub's answer for diff delver's latest release
 * (`GET /repos/lab273/diff-delver/releases/latest`), on a free port of
 * 127.0.0.1, so no test or journey asks GitHub (`releases/release-check.ts`).
 * It names the release the test sets, or answers as GitHub does when there is
 * none, fails or never answers when asked to, and records every request with
 * its headers.
 */
import { createServer, type Server } from 'node:http';
import type { ReleaseCheckOptions } from '../../src/lib/server/releases/release-check.ts';

const PATH = '/repos/lab273/diff-delver/releases/latest';

export interface ReleaseStandInState {
	/** The latest release's tag, such as `v0.3.0`; undefined, none yet, which GitHub answers 404. */
	readonly tag?: string | undefined;
	/** Answers with this status and no release, as GitHub does when it fails. */
	readonly status?: number | undefined;
	/** Never answers. */
	readonly hang?: boolean | undefined;
}

export interface ReleaseStandInRequest {
	readonly path: string;
	readonly headers: Readonly<Record<string, string | string[] | undefined>>;
}

export interface ReleaseStandIn {
	/** Where a daemon asks it, within `seconds`. */
	options(seconds?: number): ReleaseCheckOptions;
	set(state: ReleaseStandInState): void;
	readonly requests: readonly ReleaseStandInRequest[];
	close(): Promise<void>;
}

export async function startReleaseStandIn(
	first: ReleaseStandInState = {}
): Promise<ReleaseStandIn> {
	let state = first;
	const requests: ReleaseStandInRequest[] = [];
	const server: Server = createServer((request, response) => {
		requests.push({ path: request.url ?? '', headers: { ...request.headers } });
		if (state.hang === true) return;
		if (request.url !== PATH || state.tag === undefined || state.status !== undefined) {
			response.writeHead(state.status ?? 404, { 'content-type': 'application/json' });
			response.end(JSON.stringify({ message: 'Not Found' }));
			return;
		}
		response.writeHead(200, { 'content-type': 'application/json' });
		response.end(
			JSON.stringify({
				tag_name: state.tag,
				name: state.tag,
				html_url: `https://github.com/lab273/diff-delver/releases/tag/${state.tag}`,
				draft: false,
				prerelease: false
			})
		);
	});
	await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
	const address = server.address();
	if (address === null || typeof address === 'string') throw new Error('The stand-in has no port');
	const { port } = address;
	return {
		options: (seconds = 5) => ({ address: `http://127.0.0.1:${String(port)}${PATH}`, seconds }),
		set: (next) => {
			state = next;
		},
		requests,
		close: () =>
			new Promise((resolve) => {
				server.closeAllConnections();
				server.close(() => {
					resolve();
				});
			})
	};
}
