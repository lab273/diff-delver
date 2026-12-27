/** Build a temporary Kotlin project from saved Git objects, without export rules,
 * checkout conversions, or access to the source repository's index. */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseAbsolutePath, type AbsolutePath } from '#lib/core/absolute-path.tiny.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';
import { borrowObjects } from '#lib/server/git/alternates.ts';
import { describeGitError, runGitText } from '#lib/server/git/run-git.ts';

export async function kotlinGit(
	cwd: AbsolutePath,
	args: string[],
	env?: Readonly<Record<string, string>>
): Promise<string> {
	const result = await runGitText({ cwd, args, ...(env && { env }) });
	if (!result.ok) throw Error(describeGitError(result.error));
	return result.value;
}

export async function kotlinProject(
	repo: AbsolutePath,
	head: TreeId,
	work: string
): Promise<string> {
	const objects = parseAbsolutePath(
		await kotlinGit(repo, ['rev-parse', '--path-format=absolute', '--git-path', 'objects'])
	);
	const scratch = parseAbsolutePath(join(work, 'git'));
	if (!objects.ok || !scratch.ok) throw Error('Expected absolute Git paths');
	const project = join(work, 'project');
	await mkdir(project);
	await mkdir(scratch.value);
	const format = await kotlinGit(repo, ['rev-parse', '--show-object-format']);
	await kotlinGit(scratch.value, [
		'init',
		'--quiet',
		'--bare',
		'--template=',
		'--object-format=' + format,
		'.'
	]);
	// info/attributes overrides even nested .gitattributes. Keep the exact blob
	// bytes while Git handles executable bits, symlinks and path validation.
	await mkdir(join(scratch.value, 'info'), { recursive: true });
	await writeFile(
		join(scratch.value, 'info', 'attributes'),
		'* -text -crlf !eol -ident !filter !working-tree-encoding\n'
	);
	await kotlinGit(
		scratch.value,
		['--git-dir=.', '--work-tree=' + project, 'read-tree', '--reset', '-u', head],
		borrowObjects(objects.value)
	);
	return project;
}
