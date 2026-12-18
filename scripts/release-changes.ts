/** Include direct pushes as well as merged work, using the exact history being packaged. */
import { execFileSync } from 'node:child_process';
import { appendFile } from 'node:fs/promises';
import { releaseOfTag } from '../src/lib/core/release-version.tiny.ts';

export function releaseChanges(previous: string, commit: string, cwd: string): string {
	if (!/^[0-9a-f]{40}$/.test(commit) || (previous && !releaseOfTag(previous)))
		throw new Error('Invalid release range.');
	const git = (...args: string[]): string =>
		execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
	if (git('rev-parse', 'HEAD') !== commit)
		throw new Error('The checkout differs from the workflow commit.');
	const base = previous ? 'refs/tags/' + previous : '';
	if (base) {
		// A rerun of an older dispatch must never replace a newer release.
		git('merge-base', '--is-ancestor', base, commit);
		if (git('rev-parse', base + '^{commit}') === commit)
			throw new Error('There are no changes since ' + previous + '.');
	}
	const range = base ? base + '..' + commit : commit;
	const repo = 'https://github.com/lab273/diff-delver';
	const entries = git('log', '--first-parent', '--max-count=101', '--format=%H %s', range).split(
		'\n'
	);
	const lines = ['', previous ? '## Changes since ' + previous : '## Initial release', ''];
	// Bound the release body even for large ranges and unusually long subjects.
	for (const entry of entries.slice(0, 100)) {
		const sha = entry.slice(0, 40);
		// Render titles as text, including Markdown punctuation and mentions.
		const subject = (entry.length > 341 ? entry.slice(41, 341) + '…' : entry.slice(41)).replace(
			/[\\`*_{}[\]()<>@~|&]/g,
			'\\$&'
		);
		const line = `- ${subject} ([${sha.slice(0, 8)}](${repo}/commit/${sha}))`;
		lines.push(line);
	}
	if (entries.length > 100) lines.push('', 'Showing the 100 most recent changes.');
	if (previous) lines.push('', `[Full comparison](${repo}/compare/${previous}...${commit})`);
	return lines.join('\n') + '\n';
}

if (import.meta.main) {
	const changes = releaseChanges(
		process.env['PREVIOUS'] ?? '',
		process.env['COMMIT'] ?? '',
		process.cwd()
	);
	await appendFile('release/release-notes.md', changes);
}
