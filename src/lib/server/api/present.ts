/**
 * The report service's results as the API sends them (`#lib/api/schemas.ts`),
 * and its errors as HTTP answers. The routes call these; nothing else turns a
 * service value into JSON.
 *
 * The work is in `present/`, a module for each part of the API; this module
 * gives it all.
 */

export {
	diffSizeView,
	summaryView,
	storageView,
	updateView,
	listedView,
	openView,
	startView,
	suggestView,
	changeView,
	updateResponseView
} from './present/delves.ts';
export {
	historyView,
	commitsView,
	runSizeView,
	pullRequestsView,
	remoteCheckView
} from './present/choose.ts';
export { partView, fileView, marksOf, pageView, markedView, framePrefix } from './present/frame.ts';
export {
	sideColoursView,
	coloursView,
	sincePartLinesView,
	partLinesView
} from './present/lines.ts';
export { statusOf, failure, serviceFailure, badRequest } from './present/http-errors.ts';
export {
	requestsView,
	threadsView,
	promotedNotes,
	notesView,
	threadChangeView
} from './present/notes-and-threads.ts';
export { changesSinceView, sinceFileLinesView } from './present/since.ts';
export { declarationColoursView, declarationsView } from './present/declarations.ts';
export { definitionView, namesView, referencesView } from './present/code.ts';
