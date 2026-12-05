/**
 * What the app's routes need from the daemon that serves them, and where they
 * find it. The daemon (`daemon.ts`) is part of the command's build and the
 * routes are part of the app's (`build/handler.js`), so each of the daemon's
 * listeners records, for every request it hands the app, the context it serves
 * that request with, in a global the two share, and `hooks.server.ts` reads it
 * back for the request. It is the request's own, never looked up by port, so a
 * port another listener has since taken never lends a request its context.
 */
import type { IncomingMessage } from 'node:http';
import type { AgentServerSetup } from '#lib/core/agent-setup/agent-server.ts';
import type { BuildIdentity } from '#lib/core/build-identity.ts';
import type { InstanceName } from '#lib/core/instance-name.tiny.ts';
import type { Clock } from '#lib/core/clock.ts';
import type { AgentActivity } from '#lib/core/daemon/agent-activity.ts';
import type { StopReason } from '#lib/core/daemon/stop-reason.ts';
import type { ReviewWindowOutcome } from '#lib/core/daemon/review-windows.ts';
import type { CodeVersion } from '#lib/core/code-version.tiny.ts';
import type { EntryCode } from '#lib/core/entry-code.tiny.ts';
import type { ReportService } from '../reports/index.ts';
import type { ReleaseCheck } from '../releases/release-check.ts';
import type { TailnetAccess } from '../tailscale/tailnet-control.ts';
import type { AppHandler } from './app-handler.ts';
import type { DaemonLog } from './daemon-log.ts';

export interface DaemonContext {
	/**
	 * Where the request came in: on the machine's own listener, or on the one
	 * Tailscale passes the tailnet's requests to (`tailnet-listener.ts`).
	 */
	readonly reach: 'machine' | 'tailnet';
	readonly service: ReportService;
	readonly clock: Clock;
	/** Where the daemon writes what it has to say, each line with its time (`daemon-log.ts`). */
	readonly log: DaemonLog;
	readonly version: CodeVersion;
	/** Which build this is, for the header of every page (`core/build-identity.ts`). */
	readonly build: BuildIdentity;
	/** The named instance this daemon serves, for the header of every page; undefined for the default one (DESIGN 3.3). */
	readonly instance: InstanceName | undefined;
	/** How an agent is given this daemon as its MCP server: this copy, on this data folder. */
	readonly agentSetup: AgentServerSetup;
	/** The agents this daemon has heard from, which it remembers only while it runs. */
	readonly agents: AgentActivity;
	readonly isCommand: (authorization: string | undefined) => boolean;
	readonly isReviewBrowser: (cookieHeader: string | undefined) => boolean;
	/** A new single-use code that lets a browser in, for the address the command opens. */
	readonly entryCode: () => EntryCode;
	/**
	 * Opens a page of the daemon in the person's own browser, in a window that
	 * may write their drafts; what became of asking. The caller gives the page
	 * and never sees the address (`openForReview` in `daemon.ts`).
	 */
	readonly openForReview: (page: string) => Promise<ReviewWindowOutcome>;
	/** Serving on the person's tailnet: where it stands, and turning it on and off for the command. */
	readonly tailnet: TailnetAccess;
	/** Asking for the newest release (`releases/release-check.ts`): the newer one it knows of, if any. */
	readonly releases: Pick<ReleaseCheck, 'newer'>;
	/** Asks the daemon to stop once the current response is sent, saying why in its log. */
	readonly requestStop: (reason: StopReason) => void;
}

function contexts(): WeakMap<IncomingMessage, DaemonContext> {
	globalThis.diffDelverRequests ??= new WeakMap<IncomingMessage, DaemonContext>();
	return globalThis.diffDelverRequests;
}

/**
 * The app, handed each request with the context a listener serves it with:
 * `context()` as the request comes, or none while the listener has none, as
 * when it is closing, and the app then says diff delver is not around it.
 */
export function appWithContext(
	app: AppHandler,
	context: () => DaemonContext | undefined
): AppHandler {
	return (req, res, next) => {
		const daemon = context();
		if (daemon !== undefined) contexts().set(req, daemon);
		app(req, res, next);
	};
}

/** The context a listener of this process handed `req` to the app with, if any. */
export function daemonOfRequest(req: IncomingMessage | undefined): DaemonContext | undefined {
	return req === undefined ? undefined : contexts().get(req);
}
