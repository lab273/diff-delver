/**
 * The small fields the API's schemas are made of: a value made by a tiny
 * type's parse function, and the ids, counts and paths most schemas share.
 */
import { z } from 'zod';
import { type Result, ok, err } from '#lib/core/result.ts';
import type { SourceText } from '#lib/core/sources/source-text.tiny.ts';
import { parseSourceSpec, formatSourceSpec } from '#lib/core/sources/source-spec.ts';
import { reviewerMessage } from '#lib/core/reviewer-message.tiny.ts';
import type { SinceStart } from '#lib/core/since/since-files.ts';
import { readSinceStartText } from '#lib/core/since/since-view.ts';
import { parseReportId } from '#lib/core/report-id.tiny.ts';
import { textToCopy } from '#lib/core/agent-setup/text-to-copy.tiny.ts';
import { parseTimestamp } from '#lib/core/timestamp.tiny.ts';
import { parseFileCount } from '#lib/core/file-count.tiny.ts';
import { parseLineCount } from '#lib/core/line-count.tiny.ts';
import { parseUnitCount } from '#lib/core/unit-count.tiny.ts';
import { parseLineNumber } from '#lib/core/line-number.tiny.ts';
import { parseByteSize } from '#lib/core/byte-size.tiny.ts';
import { parsePixelCount } from '#lib/core/pixel-count.tiny.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseEscapedPath } from '#lib/core/path-bytes.ts';
import { type AbsolutePath, parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import { parseReviewNumber } from '#lib/core/review-number.tiny.ts';

/** A value made by a tiny type's parse function. */
export function parsed<I, T>(
	base: z.ZodType<I>,
	parse: (value: I) => Result<T, unknown>
): z.ZodType<T> {
	return base.transform((value, context) => {
		const result = parse(value);
		if (result.ok) return result.value;
		context.addIssue({ code: 'custom', message: `${JSON.stringify(value)} is not valid here` });
		return z.NEVER;
	});
}

function sourceText(text: string): Result<SourceText, unknown> {
	const spec = parseSourceSpec(text);
	return spec.ok ? ok(formatSourceSpec(spec.value)) : err(spec.error);
}

export const message = z.string().transform(reviewerMessage);

function sinceStartTextResult(text: string): Result<SinceStart, unknown> {
	const start = readSinceStartText(text);
	return start === undefined ? err(text) : ok(start);
}

/**
 * Where the changes since a review start, as the page's address and the API
 * write it: `review-1` for a finished review's version, `version-2` for an
 * earlier version (DESIGN 6.5).
 */
export const sinceStartText = parsed(z.string(), sinceStartTextResult);

export const reportId = parsed(z.string(), parseReportId);
export const toCopy = z.string().transform(textToCopy);
export const timestamp = parsed(z.number(), parseTimestamp);
export const fileCount = parsed(z.number(), parseFileCount);
export const lineCount = parsed(z.number(), parseLineCount);
export const unitCount = parsed(z.number(), parseUnitCount);
export const lineNumber = parsed(z.number(), parseLineNumber);
export const byteSize = parsed(z.number(), parseByteSize);
export const pixelCount = parsed(z.number(), parsePixelCount);
/** A version of a diff, as the page numbers them: 1 for the first, 2 after the first update. */
export const version = parsed(z.number(), parseRevisionNumber);
export const escapedPath = parsed(z.string(), parseEscapedPath);
export const absolutePath: z.ZodType<AbsolutePath> = parsed(z.string(), parseAbsolutePath);
/** A source in its one written form (`formatSourceSpec`), such as `working-tree`, `main...feature` or a pull request's address. */
export const source = parsed(z.string(), sourceText);

/** How the page groups the diff: by section with tests in them, or tests apart (DESIGN 4.4). */
export const ViewSchema = z.enum(['sections', 'tests-separate']);
export type ViewName = z.output<typeof ViewSchema>;

/** A stamp of what a frame was made from, which a page sends back. */
export const frameStamp = z.string().min(1).max(256);

/** A number written in an address, such as `?version=2`. */
export function inQuery<T>(parse: (value: number) => Result<T, unknown>): z.ZodType<T> {
	return parsed(
		z
			.string()
			.regex(/^[0-9]+$/, 'is not a whole number')
			.transform(Number),
		parse
	);
}

export const reviewNumber = parsed(z.number(), parseReviewNumber);
