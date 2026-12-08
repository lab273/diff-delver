/**
 * What the report service shares with the collaborators it is made of
 * (`pull-request-checks.ts`): its clock and how GitHub is reached. Each field
 * is here because one of them reads it.
 */
import type { Clock } from '#lib/core/clock.ts';
import type { GitHubAccess } from '../sources/github/index.ts';

export interface ServiceContext {
	readonly clock: Clock;
	/** How GitHub is reached. */
	readonly github: GitHubAccess;
}
