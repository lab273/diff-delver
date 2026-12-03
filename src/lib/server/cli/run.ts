/**
 * The command's entry in the build: runs `main` with the process's arguments
 * and exits with its status. An unexpected failure is said in one line, with
 * where to report it, not as a stack trace; in a daemon's log, with its time.
 * Output whose reader has gone, as when it is piped into `head`, is dropped
 * quietly, and the command ends as it would have.
 */
import { daemonLog } from '../daemon/daemon-log.ts';
import { systemClock } from '../system.ts';
import { main } from './main.ts';

/** A write to a pipe nobody reads any more is dropped; any other failure is thrown as before. */
function dropWhenReaderGone(error: NodeJS.ErrnoException): void {
	if (error.code !== 'EPIPE') throw error;
}
process.stdout.on('error', dropWhenReaderGone);
process.stderr.on('error', dropWhenReaderGone);

const entry = process.argv[1] ?? '';
main(process.argv.slice(2), process.cwd(), entry).then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		const message = `diff delver failed unexpectedly: ${error instanceof Error ? error.message : String(error)}. Please report this as a bug.`;
		// A daemon the command started in the background writes to its log, with the time.
		if (process.send === undefined) process.stderr.write(`${message}\n`);
		else daemonLog(systemClock)(message);
		process.exitCode = 1;
	}
);
