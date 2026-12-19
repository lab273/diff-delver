/**
 * A report as the list of Delves and every answer about one gives it, for
 * the report service and opening and updating (`open-update.ts`).
 */
import { fileCountOf } from '#lib/core/file-count.tiny.ts';
import type { DelveDiskUsage } from '#lib/core/disk-usage/delve-sizes.ts';
import { reportTitle, repositoryLabel } from '#lib/core/reports/describe-report.ts';
import type { Report, Revision } from '#lib/core/reports/report.ts';
import type { ReportSummary } from './service-types.ts';

/** The report's summary at `revision`, with what it takes on disk once measured. */
export function summaryOf(
	report: Report,
	revision: Revision,
	disk?: DelveDiskUsage
): ReportSummary {
	return {
		id: report.id,
		title: reportTitle(report.source),
		repository: repositoryLabel(report.repositoryPath),
		repositoryPath: report.repositoryPath,
		state: report.state,
		createdAt: report.createdAt,
		lastActivityAt: report.lastActivityAt,
		revision: revision.number,
		size: revision.size,
		binary: revision.binary,
		progress: revision.progress,
		leftOut: fileCountOf(revision.leftOut.length),
		pullRequest:
			report.source.kind === 'github'
				? {
						...report.source.pullRequest,
						status: report.source.status,
						branches: report.source.branches
					}
				: undefined,
		disk
	};
}
