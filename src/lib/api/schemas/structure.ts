/** Optional Kotlin evidence belongs to exactly one pair of saved trees. */
import { z } from 'zod';
import { escapedPath, lineNumber, inQuery, parsed, toCopy } from './fields.ts';
import { parseRevisionNumber } from '#lib/core/revision-number.tiny.ts';
import { parseCodeName } from '#lib/core/code/code-name.tiny.ts';

export const StructureQuery = z.object({ version: inQuery(parseRevisionNumber) });
const name = parsed(z.string(), parseCodeName);
export const KotlinAnalysis = z.object({
	phase: z.enum(['off', 'importing', 'indexing', 'resolving', 'ready', 'partial', 'failed']),
	percent: z.number().int().min(0).max(100).nullable(),
	links: z
		.array(
			z.object({
				from: escapedPath,
				line: lineNumber,
				name,
				to: escapedPath,
				target: lineNumber
			})
		)
		.max(5000)
});
export type KotlinAnalysis = z.output<typeof KotlinAnalysis>;
export function working(analysis: KotlinAnalysis): boolean {
	return ['importing', 'indexing', 'resolving'].includes(analysis.phase);
}
export const StructureSchema = z.object({
	packages: z.array(z.object({ path: escapedPath, name })),
	analysis: KotlinAnalysis,
	kotlinCommand: toCopy
});
export type StructureView = z.output<typeof StructureSchema>;
