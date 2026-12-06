/**
 * The stand-in `tailscale` command itself (`tailscale-stand-in.ts`), run by
 * Node from the small script the stand-in writes, with the stand-in's folder
 * first and then the arguments diff delver gave. It answers as Tailscale does,
 * from the state the test set in `state.json` there:
 *
 * - `status --json`: `BackendState`, `Self.DNSName` with its trailing dot,
 *   `Self.TailscaleIPs` and `CertDomains`, or, with no tailscaled, an error;
 * - `serve status --json`: what is served, in the background (what the test
 *   planted) and by each foreground `serve` running (`Foreground`);
 * - `serve --https=12321 <address>`: refused as Tailscale refuses it, saying
 *   Serve is not enabled on the tailnet and waiting when the test says so, or else
 *   serving in the foreground until it is stopped: it says so, then passes each
 *   request on to the address with the headers Tailscale sets (`Host` and
 *   `X-Forwarded-Host` the machine's name at 12321, `X-Forwarded-Proto` https,
 *   `X-Forwarded-For` the other device's address), from a free port of
 *   127.0.0.1 the test can reach, never 12321, and removes what it served when
 *   it stops;
 * - `serve --https=12321 off`: stops serving the port, in the background and
 *   for every foreground `serve`, as Tailscale does.
 *
 * Every call is recorded, with its process id, in `calls.jsonl`, and every
 * `serve` running in `serves/<pid>.json`, listed as tailscaled lists it
 * (`stillListed`): a `serve` that ends lingers for `lingerMs` when the test
 * asks, and one killed outright is gone at once. A `serve` started while
 * `ignoreTerm` is set ignores SIGTERM, a `serve` says what it says on standard
 * error when `saysOn` is, or says nothing at all while serving when `quiet` is,
 * one started while `serveHeld` is set waits to serve until it is set false
 * again, `serve status` answers what cannot be read while `garbled` is set,
 * and every call made while `hang` is set says nothing and never ends, as when
 * tailscaled hangs. It touches nothing else and never runs the machine's
 * Tailscale.
 */
import {
	appendFileSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
import { join } from 'node:path';
import {
	RunningServeSchema,
	StandInStateSchema,
	stillListed,
	type RunningServe,
	type StandInState
} from './tailscale-stand-in-state.ts';

const [folder = '', ...args] = process.argv.slice(2);
const statePath = join(folder, 'state.json');
const servesFolder = join(folder, 'serves');
const readState = (): StandInState =>
	StandInStateSchema.parse(JSON.parse(readFileSync(statePath, 'utf8')));
const writeState = (state: StandInState): void => {
	// Whole or not at all, as the test may read it meanwhile.
	writeFileSync(`${statePath}.${String(process.pid)}`, JSON.stringify(state));
	renameSync(`${statePath}.${String(process.pid)}`, statePath);
};
appendFileSync(join(folder, 'calls.jsonl'), `${JSON.stringify({ pid: process.pid, args })}\n`);

function runningServes(): RunningServe[] {
	mkdirSync(servesFolder, { recursive: true });
	return readdirSync(servesFolder).flatMap((name) => {
		try {
			const running = RunningServeSchema.parse(
				JSON.parse(readFileSync(join(servesFolder, name), 'utf8'))
			);
			if (stillListed(running, Date.now())) return [running];
			rmSync(join(servesFolder, name), { force: true });
			return [];
		} catch {
			return [];
		}
	});
}

function config(
	name: string,
	served: readonly { port: number; proxy: string }[]
): Record<string, unknown> {
	return {
		TCP: Object.fromEntries(served.map((s) => [String(s.port), { HTTPS: true }])),
		Web: Object.fromEntries(
			served.map((s) => [`${name}:${String(s.port)}`, { Handlers: { '/': { Proxy: s.proxy } } }])
		)
	};
}

function fail(message: string): never {
	process.stderr.write(`${message}\n`);
	process.exit(1);
}

/** Says something as a `serve` does, on the stream the test chose. */
function say(state: StandInState, text: string): void {
	(state.saysOn === 'stdout' ? process.stdout : process.stderr).write(text);
}

function serve(state: StandInState, port: number, target: string): void {
	if (!state.running)
		fail('failed to connect to local tailscaled; it doesn’t appear to be running');
	if (!state.operator) {
		fail(
			'Access denied: serve config denied\n\nUse `sudo tailscale serve` or set an operator with `sudo tailscale set --operator=$USER`.'
		);
	}
	if (state.serveNotEnabled) {
		// As Tailscale does: it says so on its standard output, and waits until it is turned on.
		say(
			state,
			'Serve is not enabled on your tailnet.\nTo enable, visit:\n\n         https://login.tailscale.com/f/serve?node=nExample\n'
		);
		setInterval(() => undefined, 60_000);
		return;
	}
	const name = state.dnsName.replace(/\.$/, '');
	const record = join(servesFolder, `${String(process.pid)}.json`);
	const server: Server = createServer((req, res) => {
		const headers = {
			...req.headers,
			host: `${name}:${String(port)}`,
			'x-forwarded-host': `${name}:${String(port)}`,
			'x-forwarded-proto': 'https',
			'x-forwarded-for': state.device
		};
		const passed = httpRequest(
			`${target}${req.url ?? '/'}`,
			{ method: req.method ?? 'GET', headers },
			(answer) => {
				res.writeHead(answer.statusCode ?? 502, answer.headers);
				answer.pipe(res);
			}
		);
		passed.on('error', () => {
			res.writeHead(502);
			res.end();
		});
		req.pipe(passed);
	});
	const listen = (): void => {
		server.listen({ host: '127.0.0.1', port: 0 }, listening);
	};
	const listening = (): void => {
		const address = server.address();
		const reachedAt = typeof address === 'object' && address !== null ? address.port : 0;
		mkdirSync(servesFolder, { recursive: true });
		writeFileSync(record, JSON.stringify({ pid: process.pid, port, proxy: target, reachedAt }));
		if (!state.quiet)
			say(
				state,
				`Available within your tailnet:\n\nhttps://${name}:${String(port)}/\n|-- proxy ${target}\n\nPress Ctrl+C to exit.\n`
			);
	};
	if (state.serveHeld) {
		// Serves once the test lets it, which it says in the state.
		const held = setInterval(() => {
			if (readState().serveHeld) return;
			clearInterval(held);
			listen();
		}, 20);
	} else listen();
	const stop = (): void => {
		if (state.lingerMs > 0) {
			const running = RunningServeSchema.parse(JSON.parse(readFileSync(record, 'utf8')));
			writeFileSync(record, JSON.stringify({ ...running, until: Date.now() + state.lingerMs }));
		} else rmSync(record, { force: true });
		appendFileSync(
			join(folder, 'calls.jsonl'),
			`${JSON.stringify({ pid: process.pid, ended: true })}\n`
		);
		process.exit(0);
	};
	process.on('SIGTERM', state.ignoreTerm ? () => undefined : stop);
	process.on('SIGINT', stop);
}

const state = readState();
const [first, second, third] = args;
if (state.hang) {
	// Says nothing and never ends, until it is killed.
	setInterval(() => undefined, 60_000);
} else if (first === 'status' && second === '--json') {
	if (!state.running)
		fail('failed to connect to local tailscaled; it doesn’t appear to be running');
	process.stdout.write(
		JSON.stringify({
			BackendState: state.backendState,
			Self: { DNSName: state.dnsName, TailscaleIPs: state.addresses },
			CertDomains: state.certDomains.length === 0 ? null : state.certDomains
		})
	);
} else if (first === 'serve' && second === 'status' && third === '--json') {
	if (!state.running)
		fail('failed to connect to local tailscaled; it doesn’t appear to be running');
	if (state.garbled) {
		process.stdout.write('{"TCP": ');
		process.exit(0);
	}
	const name = state.dnsName.replace(/\.$/, '');
	const foreground = Object.fromEntries(
		runningServes().map((s) => [`session-${String(s.pid)}`, config(name, [s])])
	);
	process.stdout.write(
		JSON.stringify({
			...(state.background.length === 0 ? {} : config(name, state.background)),
			...(Object.keys(foreground).length === 0 ? {} : { Foreground: foreground })
		})
	);
} else if (first === 'serve' && second?.startsWith('--https=') === true && third === 'off') {
	if (!state.operator) fail('Access denied: serve config denied');
	const port = Number(second.slice('--https='.length));
	writeState({ ...state, background: state.background.filter((s) => s.port !== port) });
	for (const running of runningServes()) {
		if (running.port === port) rmSync(join(servesFolder, `${String(running.pid)}.json`));
	}
} else if (first === 'serve' && second?.startsWith('--https=') === true && third !== undefined) {
	serve(state, Number(second.slice('--https='.length)), third);
} else {
	fail(`The stand-in tailscale does not answer ${args.join(' ')}`);
}
