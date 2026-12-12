/**
 * Going to a definition from a Delve's page (DESIGN 8.7), as its history
 * holds it: a peek is a history entry of its own, so Back closes it; opening
 * the definition replaces the peek with a step of the file reader's trail,
 * so Back goes a step back along it; and each step says how many entries it
 * is from the Delve, so Back to the review returns there in one press. What
 * an entry holds is plain data, kept with the tab's history across a reload.
 */
import type { DefinitionQuery } from '#lib/api/schemas.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';
import { parseLineNumber, type LineNumber } from '#lib/core/line-number.tiny.ts';
import { parseEscapedPath, type EscapedPath } from '#lib/core/path-bytes.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import type { Side } from '#lib/core/side.tiny.ts';

/** What a peek asks: where a name is written, and the name. */
export interface PeekAsk {
	readonly version: number;
	/** The side the line is on: the base for a removed line or a file before the changes. */
	readonly side: Side;
	/** The file's path in the diff, or with `exact` its path on the side. */
	readonly path: string;
	readonly exact: boolean;
	readonly line: number;
	readonly name: string;
	/** The line's other names, offered as buttons when a tap opened it. */
	readonly others?: readonly string[];
}

/** A file and line the reader went to along a trail. */
export interface TrailStep {
	readonly path: string;
	readonly side: Side;
	readonly line: number;
}

/** The query a peek asks the daemon, if what the history held still reads. */
export function definitionQuery(ask: PeekAsk): DefinitionQuery | undefined {
	const version = parseRevisionNumber(ask.version);
	const path = parseEscapedPath(ask.path);
	const line = parseLineNumber(ask.line);
	const name = parseCodeName(ask.name);
	if (!version.ok || !path.ok || !line.ok || !name.ok) return undefined;
	return {
		version: version.value,
		side: ask.side,
		path: path.value,
		line: line.value,
		name: name.value,
		...(ask.exact ? { exact: '1' as const } : {})
	};
}

/** A step of the trail, if what the history held still reads. */
export function trailStep(
	step: TrailStep
): { path: EscapedPath; side: Side; line: LineNumber } | undefined {
	const path = parseEscapedPath(step.path);
	const line = parseLineNumber(step.line);
	return path.ok && line.ok ? { path: path.value, side: step.side, line: line.value } : undefined;
}

/** The last part of a path, as the trail names a step. */
export function fileName(path: string): string {
	return path.split('/').at(-1) ?? path;
}
