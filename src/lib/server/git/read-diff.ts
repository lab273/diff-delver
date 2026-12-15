/**
 * Reads the diff between two trees of a repository with one fixed git invocation
 * and turns it into the model's `FileDiff` list.
 *
 * The output must not depend on the reviewed repository's settings (DESIGN 3.1).
 * Its local config (`core.bigFileThreshold`, `diff.<driver>.*`, ...), its
 * `.gitattributes` files and its `info/attributes` would all change it, and git
 * has no switch to ignore a repository's own config or `info/attributes`. So the
 * diff runs in an empty bare repository made for the purpose, which borrows the
 * reviewed repository's objects as an alternate: it sees the same trees and
 * blobs, and none of the settings.
 *
 * A partial clone (DESIGN 3.1 plans a blobless fetch for GitHub) lacks blobs
 * until they are needed, and git fetches them from the clone's promisor remote.
 * The empty repository has no remote, so the remotes that promise objects are
 * carried over, with only the settings that say where and how to fetch:
 * `remote.<name>.url`, `.promisor` and `.partialclonefilter`,
 * `extensions.partialClone`, and `url.<base>.insteadOf`. None of them changes a
 * diff. The blobs fetched land in the empty repository and go with it, so the
 * reviewed repository is never written to.
 *
 * Its output is read up to a limit (`MOST_DIFF_BYTES`, or a smaller one a test
 * gives), counted as it comes: past it git is stopped, what came is let go,
 * and the answer is `DiffTooLarge`, before any of it becomes text.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { CommitId } from '#lib/core/commit-id.tiny.ts';
import { parseByteSize, type ByteSize } from '#lib/core/byte-size.tiny.ts';
import type { DiffOutputError } from '#lib/core/diff/diff-output-error.ts';
import { MOST_DIFF_BYTES, type DiffTooLarge } from '#lib/core/diff/diff-too-large.ts';
import { parseDiffTreeOutput } from '#lib/core/diff/diff-tree-output.ts';
import { parseRawListing, type RawEntry } from '#lib/core/diff/raw-listing.ts';
import { hasOddBytes } from '#lib/core/path-bytes.ts';
import type { FileDiff } from '#lib/core/diff/file-diff.ts';
import { parseLineCount, type LineCount } from '#lib/core/line-count.tiny.ts';
import { err, ok, type Result } from '#lib/core/result.ts';
import { EMPTY_TREE, type ObjectFormat } from '#lib/core/object-format.ts';
import { parseTreeId, type TreeId } from '#lib/core/tree-id.tiny.ts';
import { filesOfListedPairs, listedPairTrees } from '#lib/core/diff/listed-pairs.ts';
import { alternatesLine } from './alternates.ts';
import { runGit, runGitText, type GitError, type GitOutput } from './run-git.ts';

/** Anything git can diff as a tree: a tree id, or a commit id standing for its tree. */
export type TreeIsh = TreeId | CommitId;

export type ReadDiffError = GitError | DiffTooLarge | DiffOutputError;

/**
 * Git can store a path the local filesystem cannot represent. Keep the raw
 * parser lossless, but refuse the comparison before it can be saved or
 * filtered. Either name of a rename or copy can be the unsupported one.
 */
function reviewable<T extends FileDiff | RawEntry>(
	result: Result<readonly T[], DiffOutputError>
): Result<readonly T[], DiffOutputError> {
	if (!result.ok) return result;
	for (const { old, new: current } of result.value) {
		if (old && hasOddBytes(old.path)) return err({ kind: 'NonUtf8Path', path: old.path });
		if (current && current.path !== old?.path && hasOddBytes(current.path))
			return err({ kind: 'NonUtf8Path', path: current.path });
	}
	return result;
}

/** What running the diff command can fail with: git's errors, or output past the limit. */
export type RunDiffError = GitError | DiffTooLarge;

/** Number of unchanged lines shown around each change. */
export const CONTEXT_LINES: LineCount = lineCount(3);

export type { ObjectFormat } from '#lib/core/object-format.ts';

function lineCount(value: number): LineCount {
	const parsed = parseLineCount(value);
	if (!parsed.ok) throw new RangeError(`Not a line count: ${value}`);
	return parsed.value;
}

/**
 * The arguments of the one git command that produces every diff, so all sources
 * give the same line identity (DESIGN 3.1). Plumbing (`diff-tree`) is used because
 * porcelain `diff` reads more user config; the `-c` settings pin the rest. It runs
 * in an isolated repository (see the top of this file), so only the defaults and
 * these settings apply.
 *
 * - `--attr-source` set to the empty tree: no `.gitattributes` from any tree or
 *   work tree, so no `-diff`, `binary`, `diff=<driver>` or `text` changes the output.
 * - `-r -z --patch-with-raw`: every file, a NUL-separated listing, then patches.
 * - `-M -C`: renames and copies (copies only from files changed in the same diff).
 * - `--histogram` and the indent heuristic: the diff algorithm. `--full-index
 *   --no-abbrev`: full ids.
 * - No colour, no external diff drivers, no textconv, submodules as one line, paths
 *   from the root.
 * - `pathspecs`, when given, limit it to those paths; renames and copies are
 *   then found only among them.
 * - `listing`, the listing alone (`--raw`), with no patches and so none of
 *   their settings: the same files, paired the same way, in far fewer bytes.
 * - `renames` off (`--no-renames`) pairs nothing, for the trees
 *   `readListedFilesDirect` makes, whose files are paired by their names.
 */
export function diffTreeArgs(
	base: TreeIsh,
	head: TreeIsh,
	format: ObjectFormat = 'sha1',
	pathspecs?: readonly string[],
	output: 'patch' | 'listing' = 'patch',
	renames: 'found' | 'off' = 'found'
): readonly string[] {
	return [
		`--attr-source=${EMPTY_TREE[format]}`,
		'-c',
		'core.quotePath=true',
		'-c',
		'core.attributesFile=',
		'-c',
		'core.bigFileThreshold=512m',
		'-c',
		'diff.suppressBlankEmpty=false',
		'-c',
		'diff.orderFile=',
		'-c',
		'diff.indentHeuristic=true',
		'-c',
		'diff.relative=false',
		'diff-tree',
		'-r',
		'-z',
		output === 'patch' ? '--patch-with-raw' : '--raw',
		'--no-color',
		'--no-ext-diff',
		'--no-textconv',
		'--histogram',
		'--indent-heuristic',
		'--no-relative',
		...(renames === 'found' ? ['-M', '-C', '-l1000'] : ['--no-renames']),
		'--full-index',
		'--no-abbrev',
		'--src-prefix=a/',
		'--dst-prefix=b/',
		// The patches' shape; `--unified` alone would ask for patches.
		...(output === 'patch' ? [`--unified=${CONTEXT_LINES}`, '--inter-hunk-context=0'] : []),
		'--ignore-submodules=none',
		'--submodule=short',
		'--end-of-options',
		base,
		head,
		...(pathspecs === undefined ? [] : ['--', ...pathspecs])
	];
}

/** The settings that say where a partial clone fetches missing objects from. */
const FETCH_SETTING =
	/^(?:extensions\.partialclone|remote\..+\.(?:url|promisor|partialclonefilter)|url\..+\.insteadof)$/;

/**
 * The repository's settings for fetching objects it lacks, as key and value
 * pairs to set in another repository: none unless it is a partial clone.
 */
async function promisorSettings(
	repository: AbsolutePath
): Promise<Result<readonly (readonly [string, string])[], GitError>> {
	const listed = await runGit({ cwd: repository, args: ['config', '--null', '--list'] });
	if (!listed.ok) return listed;
	const all = listed.value.stdout
		.toString('utf8')
		.split('\0')
		.filter((entry) => entry !== '')
		.map((entry): readonly [string, string] => {
			const newline = entry.indexOf('\n');
			return newline === -1 ? [entry, ''] : [entry.slice(0, newline), entry.slice(newline + 1)];
		})
		.filter(([key]) => FETCH_SETTING.test(key));
	const remoteOf = (key: string): string | undefined =>
		key.startsWith('remote.') ? key.slice('remote.'.length, key.lastIndexOf('.')) : undefined;
	const promisors = new Set<string>();
	for (const [key, value] of all) {
		if (key === 'extensions.partialclone') promisors.add(value);
		else if (key.endsWith('.promisor') && /^(?:true|yes|on|1)$/i.test(value)) {
			const remote = remoteOf(key);
			if (remote !== undefined) promisors.add(remote);
		}
	}
	if (promisors.size === 0) return ok([]);
	return ok(
		all.filter(([key]) => {
			const remote = remoteOf(key);
			return remote === undefined || promisors.has(remote);
		})
	);
}

/**
 * Runs the diff command for two trees of the repository at `repository` and
 * returns git's raw output, as `readDiff` reads it and `pnpm fixtures:capture`
 * records it.
 */
export async function runDiffTree(
	repository: AbsolutePath,
	base: TreeIsh,
	head: TreeIsh,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<Buffer, RunDiffError>> {
	const objects = await runGitText({
		cwd: repository,
		args: ['rev-parse', '--path-format=absolute', '--git-path', 'objects']
	});
	if (!objects.ok) return objects;
	const format = await runGitText({ cwd: repository, args: ['rev-parse', '--show-object-format'] });
	if (!format.ok) return format;
	const objectFormat: ObjectFormat = format.value === 'sha256' ? 'sha256' : 'sha1';

	const scratch = await mkdtemp(join(tmpdir(), 'diff-delver-diff-'));
	try {
		const dir = parseAbsolutePath(scratch);
		if (!dir.ok) throw new Error(`The temporary directory is not absolute: ${scratch}`);
		const init = await runGit({
			cwd: dir.value,
			args: ['init', '--quiet', '--bare', `--object-format=${objectFormat}`, '.']
		});
		if (!init.ok) return init;
		const borrowed = parseAbsolutePath(objects.value);
		if (!borrowed.ok) throw new Error(`git gave a path that is not absolute: ${objects.value}`);
		await writeFile(join(scratch, 'objects', 'info', 'alternates'), alternatesLine(borrowed.value));
		const promisor = await promisorSettings(repository);
		if (!promisor.ok) return promisor;
		for (const [key, value] of promisor.value) {
			const set = await runGit({ cwd: dir.value, args: ['config', '--add', key, value] });
			if (!set.ok) return set;
		}
		return await runDiffTreeDirect(dir.value, base, head, objectFormat, undefined, limit);
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}
}

/**
 * Runs the diff command directly in a repository diff delver owns, such as a
 * snapshot store, whose config and `info/attributes` it controls. Never use it on
 * a reviewed repository: its settings would change the output.
 */
export async function runDiffTreeDirect(
	ownRepository: AbsolutePath,
	base: TreeIsh,
	head: TreeIsh,
	format: ObjectFormat,
	pathspecs?: readonly string[],
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<Buffer, RunDiffError>> {
	const output = await runGit({
		cwd: ownRepository,
		args: diffTreeArgs(base, head, format, pathspecs),
		tooMuchPast: limit
	});
	if (!output.ok) return output;
	const past = pastLimit(output.value, limit);
	if (past !== undefined) return err(past);
	return ok(output.value.stdout);
}

/** That git was stopped once its output passed `limit`, if it was. */
function pastLimit(output: GitOutput, limit: ByteSize): DiffTooLarge | undefined {
	if (output.stopped !== 'too-much') return undefined;
	const read = parseByteSize(output.bytesRead ?? limit + 1);
	return { kind: 'DiffTooLarge', limit, read: read.ok ? read.value : limit };
}

/**
 * The listing alone of the whole diff between two trees of a repository diff
 * delver owns, with no patches: which files changed and how, renames and
 * copies paired as the whole diff pairs them, read up to `limit` as a diff is.
 */
export async function readDiffListingDirect(
	ownRepository: AbsolutePath,
	base: TreeIsh,
	head: TreeIsh,
	format: ObjectFormat,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly RawEntry[], ReadDiffError>> {
	const output = await runGit({
		cwd: ownRepository,
		args: diffTreeArgs(base, head, format, undefined, 'listing'),
		tooMuchPast: limit
	});
	if (!output.ok) return output;
	const past = pastLimit(output.value, limit);
	if (past !== undefined) return err(past);
	const listing = parseRawListing(output.value.stdout);
	return listing.ok ? reviewable(ok(listing.value.entries)) : listing;
}

/**
 * Some files of a diff's listing (`readDiffListingDirect`), each exactly as
 * the whole diff has it, without reading the whole diff's patches: each
 * entry's two sides are put in two trees made for the purpose, under a name
 * of its own, and diffed with the fixed options and renames off
 * (`core/diff/listed-pairs.ts`). The two trees are written into the
 * repository, unreferenced: tiny, and the same each time for the same
 * entries, they stay until the store is next collected.
 */
export async function readListedFilesDirect(
	ownRepository: AbsolutePath,
	entries: readonly RawEntry[],
	format: ObjectFormat,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], ReadDiffError>> {
	if (entries.length === 0) return ok([]);
	const input = listedPairTrees(entries);
	const old = await makeTree(ownRepository, input.old);
	if (!old.ok) return old;
	const now = await makeTree(ownRepository, input.new);
	if (!now.ok) return now;
	const output = await runGit({
		cwd: ownRepository,
		args: diffTreeArgs(old.value, now.value, format, undefined, 'patch', 'off'),
		tooMuchPast: limit
	});
	if (!output.ok) return output;
	const past = pastLimit(output.value, limit);
	if (past !== undefined) return err(past);
	return filesOfListedPairs(entries, output.value.stdout);
}

/** A tree written from `git mktree -z` input, its objects allowed to be missing. */
async function makeTree(
	ownRepository: AbsolutePath,
	input: string
): Promise<Result<TreeId, GitError>> {
	const made = await runGitText({
		cwd: ownRepository,
		args: ['mktree', '-z', '--missing'],
		input
	});
	if (!made.ok) return made;
	const tree = parseTreeId(made.value);
	if (!tree.ok) throw new Error(`git mktree gave no tree id: ${made.value}`);
	return ok(tree.value);
}

/** The diff between two trees of a repository diff delver owns (`runDiffTreeDirect`). */
export async function readDiffDirect(
	ownRepository: AbsolutePath,
	base: TreeIsh,
	head: TreeIsh,
	format: ObjectFormat,
	pathspecs?: readonly string[],
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], ReadDiffError>> {
	const output = await runDiffTreeDirect(ownRepository, base, head, format, pathspecs, limit);
	if (!output.ok) return err(output.error);
	return reviewable(parseDiffTreeOutput(output.value));
}

/** The diff between two trees of the repository at `repository`, one entry per changed file. */
export async function readDiff(
	repository: AbsolutePath,
	base: TreeIsh,
	head: TreeIsh,
	limit: ByteSize = MOST_DIFF_BYTES
): Promise<Result<readonly FileDiff[], ReadDiffError>> {
	const output = await runDiffTree(repository, base, head, limit);
	if (!output.ok) return err(output.error);
	return reviewable(parseDiffTreeOutput(output.value));
}
