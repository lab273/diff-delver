import type { FileStatus } from '../file-status.tiny.ts';
import type { ByteOffset } from '../byte-offset.tiny.ts';
import type { FileCount } from '../file-count.tiny.ts';
import type { LineNumber } from '../line-number.tiny.ts';
import type { PatchCount } from '../patch-count.tiny.ts';
import { shownRepoPath } from '../shown-path.tiny.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import type { RepoPath } from '../repo-path.tiny.ts';

/**
 * A changed path is unsupported or git's output does not match the expected format.
 */
export type DiffOutputError =
	| { readonly kind: 'NonUtf8Path'; readonly path: RepoPath }
	| {
			/** The NUL-separated file listing did not have the expected shape. */
			readonly kind: 'MalformedRawListing';
			/** Byte offset in the output where reading stopped. */
			readonly offset: ByteOffset;
			readonly detail: string;
	  }
	| {
			/** The patch text did not have the expected shape. */
			readonly kind: 'MalformedPatch';
			/** 1-based line of the patch text where reading stopped. */
			readonly line: LineNumber;
			readonly detail: string;
	  }
	| {
			/** The listing and the patch text describe different numbers of files. */
			readonly kind: 'PatchCountMismatch';
			readonly listedFiles: FileCount;
			readonly expectedPatches: PatchCount;
			readonly foundPatches: PatchCount;
	  }
	| {
			/** A file's patch does not match how the listing says the file changed. */
			readonly kind: 'PatchMismatch';
			readonly path: RepoPath;
			readonly status: FileStatus;
			readonly detail: string;
	  };

/** What happened and what to do next, for the reviewer. */
export function describeDiffOutputError(error: DiffOutputError): ReviewerMessage {
	return reviewerMessage(diffOutputErrorText(error));
}

function diffOutputErrorText(error: DiffOutputError): string {
	const report =
		'This is a bug in diff delver, not in your repository. Please report it with your git version.';
	switch (error.kind) {
		case 'NonUtf8Path':
			return `Cannot review this change because the filename ${shownRepoPath(error.path)} is not valid UTF-8. Rename the file using UTF-8 or choose a comparison that excludes it.`;
		case 'MalformedRawListing':
			return `git's list of changed files could not be read (at byte ${error.offset}: ${error.detail}). ${report}`;
		case 'MalformedPatch':
			return `git's diff could not be read (line ${error.line}: ${error.detail}). ${report}`;
		case 'PatchCountMismatch':
			return `git listed ${error.listedFiles} changed files, which should give ${error.expectedPatches} patches, but its diff has ${error.foundPatches}. ${report}`;
		case 'PatchMismatch':
			return `git's diff of ${shownRepoPath(error.path)} does not match its status (${error.status}): ${error.detail}. ${report}`;
	}
}
