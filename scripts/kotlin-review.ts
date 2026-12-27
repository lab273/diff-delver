/** Explicit, local, trusted-project experiment. A Gradle import runs code from HEAD.
 * The daemon only reads the progress and links, keyed by the exact pair of trees.
 * Usage after pnpm build: node scripts/kotlin-review.ts repo base head data-directory intellij-server
 */
import { execFileSync } from 'node:child_process';
import {
	realpathSync,
	mkdirSync,
	mkdtempSync,
	renameSync,
	rmSync,
	writeFileSync,
	readFileSync,
	lstatSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseStoreId } from '#lib/core/store-id.tiny.ts';
import { parseSnapshotId } from '#lib/core/snapshot-id.tiny.ts';
import { openSnapshotRef } from '#lib/server/store/snapshots.ts';
import { parseAbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { RepoPath } from '#lib/core/repo-path.tiny.ts';
import { makeDiff } from '#lib/core/diff/diff.ts';
import type { RangeSet } from '#lib/core/range-set.ts';
import { readDiff } from '#lib/server/git/read-diff.ts';
import { escapedRepoPath } from '#lib/core/path-bytes.ts';
import { parseTreeId } from '#lib/core/tree-id.tiny.ts';
import { lineNumberOf } from '#lib/core/line-number.tiny.ts';
import { parseLineText } from '#lib/core/line-text.tiny.ts';
import type { Result } from '#lib/core/result.ts';
import type { CodeTags } from '#lib/core/code/tags.ts';
import { CodeReader } from '#lib/server/code/code-reader.ts';
import { analysisFile } from '#lib/server/code/kotlin-analysis.ts';
import type { KotlinAnalysis } from '#lib/api/schemas/structure.ts';
import { withKotlinServer } from './kotlin-lsp.ts';

function value<T>(result: Result<T, unknown>): T {
	if (!result.ok) throw Error('Invalid Git input');
	return result.value;
}
function git(repo: string, ...args: string[]): string {
	return execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

/** Use the saved trees even for uncommitted work or a branch that has moved on. */
async function inputs(args: string[]) {
	const [repo, before, after, data, binary] = args;
	if (!repo || !before || !after || !data || args.length > 5)
		throw Error(
			'Expected --snapshot DATA STORE SNAPSHOT or REPO BASE HEAD DATA, followed by an optional server path.'
		);
	if (repo === '--snapshot') {
		const directory = value(parseAbsolutePath(resolve(before)));
		const saved = await openSnapshotRef(directory, {
			store: value(parseStoreId(after)),
			snapshot: value(parseSnapshotId(data))
		});
		if (!saved.ok)
			throw Error('Cannot open the saved snapshot. Copy the command again from this Delve.');
		const { store, base, head } = saved.value;
		return { repo: store.dir, base, head, data: directory, binary };
	}
	const tree = (ref: string) =>
		value(
			parseTreeId(git(repo, 'rev-parse', '--verify', '--end-of-options', ref + '^{tree}').trim())
		);
	return { repo, base: tree(before), head: tree(after), data, binary };
}

const { repo, base, head, data, binary } = await inputs(process.argv.slice(2));
const server = binary ?? process.env['KOTLIN_LSP'] ?? 'intellij-server';
const out = analysisFile(resolve(data), base, head);
mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
const controller = new AbortController();
function interrupt(signal: NodeJS.Signals): void {
	process.exitCode = signal === 'SIGINT' ? 130 : 143;
	controller.abort();
}
process.on('SIGINT', interrupt);
process.on('SIGTERM', interrupt);
const work = realpathSync(mkdtempSync(join(tmpdir(), 'dd-kotlin-')));
const project = join(work, 'project');
let report: KotlinAnalysis = { phase: 'importing', percent: null, links: [] };
function save(): void {
	const next = out + '.' + String(process.pid);
	writeFileSync(next, JSON.stringify(report), { mode: 0o600 });
	renameSync(next, out);
}
function progress(phase: KotlinAnalysis['phase'], percent: number | null): void {
	if (report.phase === phase && report.percent === percent) return;
	report = { phase, percent, links: [] };
	console.log(phase, percent ?? '');
	save();
}
const heartbeat = setInterval(save, 30000);
try {
	console.log(
		'Importing a trusted project. Gradle can run build scripts and download dependencies.'
	);
	save();
	const archive = join(work, 'tree.tar');
	git(repo, 'archive', '--format=tar', '--output=' + archive, head);
	mkdirSync(project);
	execFileSync('tar', ['-xf', archive, '-C', project]);
	const diff = value(
		makeDiff(value(await readDiff(value(parseAbsolutePath(resolve(repo))), base, head)))
	);
	const files = new Map<string, { path: RepoPath; tags: CodeTags; changed: RangeSet }>();
	const names = new Set<string>();
	let incomplete = false;
	const reader = new CodeReader(console.warn);
	try {
		for (const entry of diff.files) {
			controller.signal.throwIfAborted();
			const path = entry.file.new?.path;
			if (!path?.endsWith('.kt')) continue;
			const file = join(project, path);
			if (!lstatSync(file, { throwIfNoEntry: false })?.isFile()) {
				incomplete = true;
				continue;
			}
			const text = readFileSync(file, 'utf8');
			const read = await reader.read(
				text.split('\n').map((l) => value(parseLineText(l))),
				'kotlin'
			);
			const tags = read.ok ? read.value?.tags : undefined;
			if (!tags) {
				incomplete = true;
				continue;
			}
			for (const d of tags.definitions) if (!d.local) names.add(d.name);
			files.set(pathToFileURL(file).href, { path, tags, changed: entry.changed.new });
		}
	} finally {
		await reader.close();
	}
	controller.signal.throwIfAborted();
	const queries = Array.from(files, ([uri, f]) =>
		f.tags.references
			.filter((r) => f.changed.has(r.line) && names.has(r.name))
			.map((r) => ({ uri, from: f.path, r }))
	).flat();
	const links: KotlinAnalysis['links'] = [];
	const batch = queries.slice(0, 5000);
	const warned =
		batch.length > 0 &&
		(await withKotlinServer(
			server.includes('/') ? resolve(server) : server,
			work,
			project,
			controller.signal,
			progress,
			async (lookup) => {
				let count = 0;
				for (const { uri, from, r } of batch) {
					progress('resolving', Math.floor((100 * count++) / batch.length));
					const location = await lookup(uri, r.line, r.column);
					if (!location) {
						incomplete = true;
						continue;
					}
					const dest = files.get(location.uri);
					if (!dest || dest.path === from) continue;
					if (
						!dest.tags.definitions.some(
							(d) =>
								!d.local && d.name === r.name && d.first <= location.line && d.last >= location.line
						)
					)
						continue;
					links.push({
						from: escapedRepoPath(from),
						line: r.line,
						name: r.name,
						to: escapedRepoPath(dest.path),
						target: lineNumberOf(location.line)
					});
				}
			}
		));
	report = {
		phase: warned || incomplete || batch.length < queries.length ? 'partial' : 'ready',
		percent: null,
		links
	};
	save();
	console.log(
		report.phase,
		files.size,
		'files,',
		batch.length,
		'uses checked,',
		links.length,
		'links between changed files'
	);
} catch (error) {
	progress('failed', null);
	if (!controller.signal.aborted) {
		if (
			error instanceof Error &&
			'code' in error &&
			error.code === 'ENOENT' &&
			'syscall' in error &&
			error.syscall === 'spawn ' + server
		)
			throw Error(
				'Kotlin LSP missing. Add intellij-server to PATH or set KOTLIN_LSP to its full path.',
				{ cause: error }
			);
		throw error;
	}
	console.error('Kotlin analysis cancelled.');
} finally {
	process.off('SIGINT', interrupt);
	process.off('SIGTERM', interrupt);
	clearInterval(heartbeat);
	rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
