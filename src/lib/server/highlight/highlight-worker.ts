/**
 * The daemon's highlighting worker, a thread of its own (`worker_threads`):
 * the one place Shiki runs in the daemon (`highlighter.ts`), so preparing a
 * grammar, which takes one long synchronous step the first time a language is
 * used (half a second for C++), never holds up the daemon's own thread.
 *
 * It takes a side of a file's lines and its language, colours them as
 * `colourLines` does, a slice at a time with other work between slices, so the
 * files it colours at once take turns, and sends their colours back packed, the
 * two arrays moved rather than copied. `colour-worker.ts` starts it, sends it
 * work and starts it again should it end. Before each slice of a file other
 * than the last it says which file it is on, so a slice that never ends is
 * known to be that file's.
 *
 * In the build it is an entry of its own, `build/cli/highlight-worker.js`,
 * beside the command (`vite.cli.config.ts`); from the sources, as under Vitest
 * or `pnpm dev`, Node runs this file as it is.
 */
import { parentPort, type MessagePort } from 'node:worker_threads';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { colourLines, prepareHighlighter } from './highlighter.ts';
import { PackedColours } from './packed-colours.ts';
import { ColourRequestSchema, RequestIdSchema, type ColourReply } from './worker-messages.ts';

function workerPort(): MessagePort {
	if (parentPort === null) throw new Error('The highlighting worker runs only as a worker thread');
	return parentPort;
}
const port = workerPort();

function linesOf(texts: readonly string[]): readonly LineText[] | undefined {
	const lines: LineText[] = [];
	for (const text of texts) {
		const line = parseLineText(text);
		if (!line.ok) return undefined;
		lines.push(line.value);
	}
	return lines;
}

/** What the worker says it could not do, on standard error, which reaches the daemon's log. */
function say(line: string): void {
	process.stderr.write(`The highlighting worker: ${line}\n`);
}

/** The file the worker last said it was colouring. */
let colouring: number | undefined;

/** Says which file the worker is about to colour a slice of, when it is another than the last. */
function turningTo(id: number): void {
	if (colouring === id) return;
	colouring = id;
	const turned: ColourReply = { id, kind: 'colouring' };
	port.postMessage(turned);
}

/** The reply to a request: its colours, or why it could not be coloured. */
async function replyTo(message: unknown): Promise<ColourReply | undefined> {
	const request = ColourRequestSchema.safeParse(message);
	if (!request.success) {
		// Never thrown, which would end the worker and every file it has.
		const id = RequestIdSchema.safeParse(message);
		if (id.success) {
			return {
				id: id.data.id,
				kind: 'failed',
				why: `It was sent what it cannot read: ${request.error.message}`
			};
		}
		say(`it was sent what it cannot read, with no id to answer: ${request.error.message}`);
		return undefined;
	}
	const { id, language } = request.data;
	const lines = linesOf(request.data.lines);
	if (lines === undefined)
		return { id, kind: 'failed', why: 'A line it was sent holds a line break' };
	try {
		const { runs, starts } = PackedColours.of(
			await colourLines(lines, language, () => {
				turningTo(id);
			})
		).parts;
		return { id, kind: 'coloured', runs, starts };
	} catch (error) {
		return { id, kind: 'failed', why: String(error) };
	}
}

async function answer(message: unknown): Promise<void> {
	const reply = await replyTo(message);
	if (reply === undefined) return;
	// Moved to the daemon, not copied.
	const moved = reply.kind === 'coloured' ? [reply.runs.buffer, reply.starts.buffer] : [];
	port.postMessage(reply, moved);
}

port.on('message', (message: unknown) => {
	answer(message).catch((error: unknown) => {
		say(`it could not answer: ${String(error)}`);
	});
});

// Made at once: the worker is started only when colours are about to be wanted.
// Once made, it says it is ready, so the daemon knows it started.
void prepareHighlighter().then(() => {
	const ready: ColourReply = { kind: 'ready' };
	port.postMessage(ready);
});
