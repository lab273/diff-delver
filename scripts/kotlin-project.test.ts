import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { emptyRepo } from '../tests/support/fixture-repos.ts';
import { absolutePath } from '../tests/support/git-repo.ts';
import { kotlinProject } from './kotlin-project.ts';

it('imports the exact saved Kotlin tree from a bare store despite Git settings and attributes', async () => {
	const repo = await emptyRepo();
	await repo.write('.gitattributes', 'gradlew export-ignore\n');
	await repo.write('src/.gitattributes', '*.kt export-ignore text eol=crlf ident\n');
	const source = '// $Id$\nclass Saved\n';
	await repo.write('src/App.kt', source);
	await repo.write('gradlew', 'saved wrapper');
	await repo.setExecutable('gradlew', true);
	const { tree } = await repo.commit('saved');
	const store = absolutePath(join(repo.dir, 'store.git'));
	await repo.git('clone', '--quiet', '--bare', '.', store);
	await repo.write('src/App.kt', 'class Later');
	const work = join(repo.dir, 'analysis with spaces');
	await mkdir(work);
	const config = join(work, 'gitconfig');
	await writeFile(config, '[safe]\n bareRepository = explicit\n');
	vi.stubEnv('GIT_CONFIG_GLOBAL', config);
	try {
		const project = await kotlinProject(store, tree, work);
		expect(await readFile(join(project, 'src/App.kt'), 'utf8')).toBe(source);
		expect((await stat(join(project, 'gradlew'))).mode & 0o100).toBe(0o100);
	} finally {
		vi.unstubAllEnvs();
	}
});
