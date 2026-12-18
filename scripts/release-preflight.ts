/** Allocate once at dispatch. Before publishing, recheck the exact version and notes base. */
import { appendFile, readFile } from 'node:fs/promises';
import {
	compareReleases,
	isCalendarVersion,
	parseReleaseVersion,
	releaseOfTag,
	releaseTag,
	type ReleaseVersion
} from '../src/lib/core/release-version.tiny.ts';
import { err, ok, type Result } from '../src/lib/core/result.ts';

export interface PreflightInput {
	readonly createdAt: string;
	readonly commit: string;
	readonly ref: string;
	readonly tags: readonly string[];
	readonly releases: readonly string[];
	readonly planned?: { readonly version: string; readonly previous: string };
}

function newest(names: readonly string[]): ReleaseVersion | undefined {
	let latest: ReleaseVersion | undefined;
	for (const name of names) {
		const version = releaseOfTag(name);
		if (version && (!latest || compareReleases(version, latest) > 0)) latest = version;
	}
	return latest;
}

export function preflight(input: PreflightInput): Result<
	{
		version: ReleaseVersion;
		tag: string;
		previous: string;
	},
	string
> {
	if (input.ref !== 'refs/heads/main') return err('Start Release from main.');
	if (!/^[0-9a-f]{40}$/.test(input.commit)) return err('Missing or invalid workflow commit.');
	const date = new Date(input.createdAt);
	if (!Number.isFinite(date.getTime()) || !input.createdAt.endsWith('Z'))
		return err('Missing or invalid UTC workflow creation time.');
	const month = date.toISOString().slice(0, 7).replace('-', '.') + '.';
	const published = newest(input.releases);
	const previous = published ? releaseTag(published) : '';
	const latest = newest([...input.tags, ...input.releases]);
	const next = latest?.startsWith(month) ? Number(latest.slice(month.length)) + 1 : 1;
	if (next > 999) return err('Monthly release limit reached (999).');
	const version = parseReleaseVersion(month + String(next).padStart(3, '0'));
	if (!version.ok || !isCalendarVersion(version.value)) return err('Invalid calendar version.');
	if (latest && compareReleases(version.value, latest) <= 0)
		return err('A later release or tag exists. Start a new run from main.');
	if (
		input.planned &&
		(input.planned.version !== version.value || input.planned.previous !== previous)
	)
		return err(
			'Tags or releases changed after planning. Check for a draft or partial release before starting a new run.'
		);
	return ok({ version: version.value, tag: releaseTag(version.value), previous });
}

async function lines(path: string | undefined): Promise<string[]> {
	if (!path) throw new Error('Missing file of existing release names.');
	return (await readFile(path, 'utf8')).split('\n').filter(Boolean);
}

async function main(): Promise<number> {
	const env = process.env;
	const stage = env['STAGE'];
	if (stage !== 'before-tests' && stage !== 'before-release') {
		process.stdout.write('::error::STAGE is not before-tests or before-release.\n');
		return 1;
	}
	const checked = preflight({
		createdAt: env['CREATED_AT'] ?? '',
		commit: env['COMMIT'] ?? '',
		ref: env['REF'] ?? '',
		tags: await lines(env['TAGS_FILE']),
		releases: await lines(env['RELEASES_FILE']),
		...(stage === 'before-release'
			? {
					planned: {
						version: env['RELEASE_VERSION'] ?? '',
						previous: env['PREVIOUS'] ?? ''
					}
				}
			: {})
	});
	if (!checked.ok) {
		process.stdout.write(`::error title=The release was refused::${checked.error}\n`);
		return 1;
	}
	const { version, tag, previous } = checked.value;
	process.stdout.write(`Releasing ${version} as ${tag} from ${env['COMMIT'] ?? ''}.\n`);
	const output = env['GITHUB_OUTPUT'];
	if (output) await appendFile(output, `version=${version}\ntag=${tag}\nprevious=${previous}\n`);
	return 0;
}

if (import.meta.main) process.exitCode = await main();
