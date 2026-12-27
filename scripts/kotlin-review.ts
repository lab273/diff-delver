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
import { parseRepoPath } from '#lib/core/repo-path.tiny.ts';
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
const [repo, before, after, data, binary] = process.argv.slice(2);
if (!repo || !before || !after || !data || !binary)
	throw Error(
		'Expected repository, base, head, daemon data directory and intellij-server path. Run only on trusted commits. Gradle can execute build scripts.'
	);
function git(...args: string[]): string {
	return execFileSync('git', args, { cwd: repo, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}
const tree = (ref: string) =>
	value(parseTreeId(git('rev-parse', '--verify', '--end-of-options', ref + '^{tree}').trim()));
const base = tree(before),
	head = tree(after);
const out = analysisFile(resolve(data), base, head);
mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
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
	git('archive', '--format=tar', '--output=' + archive, head);
	mkdirSync(project);
	execFileSync('tar', ['-xf', archive, '-C', project]);
	const paths = git(
		'diff',
		'--name-only',
		'-z',
		'--diff-filter=AMT',
		'--no-renames',
		base,
		head,
		'--',
		'*.kt'
	)
		.split('\0')
		.filter(Boolean);
	const files = new Map<string, { path: string; tags: CodeTags; changed: Set<number> }>();
	const names = new Set<string>();
	let incomplete = false;
	const reader = new CodeReader(console.warn);
	try {
		for (const path of paths) {
			const file = join(project, value(parseRepoPath(path)));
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
			const changed = new Set<number>();
			for (const hunk of git(
				'diff',
				'--no-textconv',
				'--no-ext-diff',
				'--no-renames',
				'-U0',
				base,
				head,
				'--',
				':(literal)' + path
			).matchAll(/^@@ -[\d,]+ \+(\d+)(?:,(\d+))? @@/gm)) {
				const start = Number(hunk[1]),
					count = Number(hunk[2] ?? 1);
				for (let i = 0; i < count; i++) changed.add(start + i);
			}
			for (const d of tags.definitions) if (!d.local) names.add(d.name);
			files.set(pathToFileURL(file).href, { path, tags, changed });
		}
	} finally {
		await reader.close();
	}
	const queries = Array.from(files, ([uri, f]) =>
		f.tags.references
			.filter((r) => f.changed.has(r.line) && names.has(r.name))
			.map((r) => ({ uri, from: f.path, r }))
	).flat();
	const links: KotlinAnalysis['links'] = [];
	const batch = queries.slice(0, 5000);
	const warned =
		batch.length > 0 &&
		(await withKotlinServer(resolve(binary), work, project, progress, async (lookup) => {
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
					from: escapedRepoPath(value(parseRepoPath(from))),
					line: r.line,
					name: r.name,
					to: escapedRepoPath(value(parseRepoPath(dest.path))),
					target: lineNumberOf(location.line)
				});
			}
		}));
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
	throw error;
} finally {
	clearInterval(heartbeat);
	rmSync(work, { recursive: true, force: true, maxRetries: 3 });
}
