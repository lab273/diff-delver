/**
 * A process that starts a `tailscale serve` as a daemon does
 * (`#lib/server/tailscale/tailscale-command.ts`), for tests that end it in
 * ways a daemon can end and check that its `serve` ends with it. Run by Node
 * with the `tailscale` command and the listener's port: it prints the
 * `serve`'s process id once it serves, or `failed`, and then exits when its
 * standard input says `exit`, or waits until it is killed.
 */
import { createInterface } from 'node:readline';
import { parsePortNumber } from '#lib/core/port-number.tiny.ts';
import { tailscaleCommand } from '#lib/core/tailscale/tailscale-command.tiny.ts';
import { startServe } from '#lib/server/tailscale/tailscale-command.ts';

const [command = '', listener = ''] = process.argv.slice(2);
const port = parsePortNumber(Number(listener));
if (!port.ok) throw new Error(`Not a port: ${listener}`);
const started = await startServe(
	tailscaleCommand(command),
	port.value,
	new AbortController().signal
);
process.stdout.write(started.ok ? `${String(started.value.pid)}\n` : 'failed\n');
createInterface({ input: process.stdin }).on('line', (line) => {
	if (line === 'exit') process.exit(0);
});
