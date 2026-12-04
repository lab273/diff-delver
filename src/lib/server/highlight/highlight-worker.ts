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
 * work and starts it again should it end.
 *
 * In the build it is an entry of its own, `build/cli/highlight-worker.js`,
 * beside the command (`vite.cli.config.ts`); from the sources, as under Vitest
 * or `pnpm dev`, Node runs this file as it is.
 */
import { parentPort, type MessagePort } from 'node:worker_threads';
import { parseLineText, type LineText } from '#lib/core/line-text.tiny.ts';
import { colourLines, prepareHighlighter } from './highlighter.ts';
import { PackedColours } from './packed-colours.ts';
import { ColourRequestSchema, type ColourReply } from './worker-messages.ts';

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

async function answer(message: unknown): Promise<void> {
	const request = ColourRequestSchema.safeParse(message);
	if (!request.success) {
		// Nothing to answer by: the daemon sends only what the schema allows.
		throw new Error(
			`The highlighting worker was sent what it cannot read: ${request.error.message}`
		);
	}
	const { id, language } = request.data;
	const lines = linesOf(request.data.lines);
	let reply: ColourReply;
	if (lines === undefined) {
		reply = { id, kind: 'failed', why: 'A line it was sent holds a line break' };
	} else {
		try {
			const { runs, starts } = PackedColours.of(await colourLines(lines, language)).parts;
			reply = { id, kind: 'coloured', runs, starts };
		} catch (error) {
			reply = { id, kind: 'failed', why: String(error) };
		}
	}
	// Moved to the daemon, not copied.
	const moved = reply.kind === 'coloured' ? [reply.runs.buffer, reply.starts.buffer] : [];
	port.postMessage(reply, moved);
}

port.on('message', (message: unknown) => {
	void answer(message);
});

// Made at once: the worker is started only when colours are about to be wanted.
void prepareHighlighter();
