/**
 * What the pages say of a newer release of diff delver (DESIGN 2, "Upgrades";
 * `core/releases/newer-release.ts`): the release running, the newer one the
 * daemon knows of, and whether the person lets it ask. The layout's server
 * load reads them with the page (`app:release`), and the layout hands each
 * read to this, made once and offered as context. The notice is shown,
 * quietly beside the build and in a Delve's More menu, only while asking is
 * on and a newer release is known; each opens one dialog (`NewerRelease.svelte`),
 * with the command that upgrades and the switch that stops the asking.
 *
 * `tests/support/newer-release.spec.ts` checks what the pages say, with
 * `makeJourneyWorld`'s `release` option, which makes the daemon a release whose
 * newest release is a stand-in's.
 */
import { getContext, setContext } from 'svelte';
import { invalidate } from '$app/navigation';
import { describeApiError } from '#lib/api/client.ts';
import type { ReleaseVersion } from '#lib/core/release-version.tiny.ts';
import { pageClient } from './client.ts';

const KEY = Symbol('release notice');

/** What the layout's load reads of releases. */
export interface ReleaseRead {
	/** The release running; null for a build that is no release, which never asks. */
	readonly running: ReleaseVersion | null;
	/** The newer release the daemon knows of, whatever the setting; null when none. */
	readonly newer: ReleaseVersion | null;
	/** Whether the person lets diff delver ask for a newer release. */
	readonly checking: boolean;
}

export class ReleaseNotice {
	read = $state<ReleaseRead>({ running: null, newer: null, checking: true });
	/** Whether the dialog that says it in full is open. */
	dialogOpen = $state(false);
	/** Why the setting could not be changed, when it could not; empty otherwise. */
	problem = $state('');

	constructor(first: ReleaseRead) {
		this.read = first;
	}

	/** The newer release to say is out, while the person lets diff delver ask. */
	get shown(): ReleaseVersion | undefined {
		return this.read.checking && this.read.newer !== null ? this.read.newer : undefined;
	}

	take(read: ReleaseRead): void {
		this.read = read;
	}

	/** Turns asking for a newer release on or off, and reads what the pages say again. */
	async setChecking(on: boolean): Promise<void> {
		this.problem = '';
		const changed = await pageClient().changeSetting({ name: 'check-releases', value: on });
		if (!changed.ok) {
			this.problem = describeApiError(changed.error);
			return;
		}
		this.read = { ...this.read, checking: changed.value.checkReleases };
		await invalidate('app:release');
	}
}

/** Makes the layout's notice, from what its load read, and offers it to the pages under it. */
export function provideReleaseNotice(first: ReleaseRead): ReleaseNotice {
	const notice = new ReleaseNotice(first);
	setContext(KEY, notice);
	return notice;
}

/** The notice of the layout this page is drawn in. */
export function releaseNotice(): ReleaseNotice {
	const notice: unknown = getContext(KEY);
	if (!(notice instanceof ReleaseNotice)) {
		throw new Error('The notice of a newer release is offered by the layout, which is missing.');
	}
	return notice;
}
