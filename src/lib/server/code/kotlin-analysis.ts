/** Only the local experiment writes here. A browser can request a saved version, never a path. */
import { join } from 'node:path';
import { readFile, stat } from 'node:fs/promises';
import { KotlinAnalysis, working } from '#lib/api/schemas/structure.ts';
import type { TreeId } from '#lib/core/tree-id.tiny.ts';

export function analysisFile(data: string, base: TreeId, head: TreeId): string {
	return join(data, 'kotlin-analysis', base + '-' + head + '.json');
}

export async function readAnalysis(
	data: string,
	base: TreeId,
	head: TreeId
): Promise<KotlinAnalysis> {
	const path = analysisFile(data, base, head);
	try {
		const info = await stat(path);
		if (info.size > 8 * 1024 * 1024) return { phase: 'failed', percent: null, links: [] };
		const result = KotlinAnalysis.parse(JSON.parse(await readFile(path, 'utf8')));
		if (working(result) && Date.now() - info.mtimeMs > 120000)
			return { phase: 'failed', percent: null, links: [] };
		return result;
	} catch (error) {
		return {
			phase:
				error instanceof Error && 'code' in error && error.code === 'ENOENT' ? 'off' : 'failed',
			percent: null,
			links: []
		};
	}
}
