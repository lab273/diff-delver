/** The changes since a review or an earlier version (DESIGN 6.5) as the API gives them. */
import type { SinceFile } from '#lib/core/since/since-files.ts';
import type {
	SinceFileView,
	ChangesSinceView,
	SinceLineView,
	SinceFileLines
} from '#lib/api/schemas.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import type { ChangesSince, SinceFileContent } from '../../reports/index.ts';
import type { SinceLine } from '#lib/core/since/since-lines.ts';
import { sidesView } from './lines.ts';

/** One file of the changes since as the API gives it. */
export function sinceFileView(file: SinceFile): SinceFileView {
	const { change } = file;
	const oldPath = change.old?.path;
	return {
		path: escapedRepoPath(change.path),
		oldPath: oldPath === undefined || oldPath === change.path ? null : escapedRepoPath(oldPath),
		kind: file.kind,
		change: file.words,
		added: file.added,
		removed: file.removed,
		putBack: file.putBack,
		inDiff: file.inDiff === undefined ? null : escapedRepoPath(file.inDiff)
	};
}

/** The changes since an earlier version as the API gives them (DESIGN 6.5). */
export function changesSinceView(since: ChangesSince): ChangesSinceView {
	return {
		version: since.version,
		from: since.from,
		review: since.review ?? null,
		movement: since.movement,
		base: since.base ?? null,
		movementWords: since.movementWords,
		files: since.files.map(sinceFileView)
	};
}

function sinceLineView(line: SinceLine): SinceLineView {
	switch (line.kind) {
		case 'context':
			return {
				kind: 'context',
				old: line.line.old,
				new: line.line.new,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd
			};
		case 'deleted':
			return {
				kind: 'deleted',
				old: line.line.old,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd,
				unit: line.unit ?? null
			};
		case 'added':
			return {
				kind: 'added',
				new: line.line.new,
				text: line.line.text,
				noNewlineAtEnd: line.line.noNewlineAtEnd,
				unit: line.unit ?? null
			};
	}
}

/** One file of the changes since, as it draws, as the API gives it. */
export function sinceFileLinesView(content: SinceFileContent): SinceFileLines {
	return {
		file: sinceFileView(content.file),
		blocks: content.blocks.map((block): SinceFileLines['blocks'][number] => {
			switch (block.kind) {
				case 'hidden':
					return { kind: 'hidden', old: block.old, new: block.new };
				case 'hunk':
					return { kind: 'hunk', heading: block.heading, lines: block.lines.map(sinceLineView) };
			}
		}),
		tooLarge: content.tooLarge ?? null,
		...sidesView(content)
	};
}
