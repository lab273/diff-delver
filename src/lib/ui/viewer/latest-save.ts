/**
 * Saves the value chosen last, one save at a time. A choice made while an
 * earlier one is being saved waits, and only the latest of those waiting is
 * sent once that save is answered, so pressing a key several times in a row
 * leaves the last choice remembered, not whichever save the daemon happened
 * to answer last.
 */

/** How a `LatestSave` sends a value and is told how it went. */
export interface LatestSaveHow<T, R> {
	/** Sends one value to be saved. */
	readonly send: (value: T) => Promise<R>;
	/** Whether a save is under way, as it starts and as it is answered. */
	readonly busy: (saving: boolean) => void;
	/**
	 * A save was answered. `latest` is whether nothing was chosen since it was
	 * sent, so what it says is still worth saying.
	 */
	readonly answered: (value: T, result: R, latest: boolean) => void;
}

export class LatestSave<T, R> {
	readonly #how: LatestSaveHow<T, R>;
	#saving = false;
	/** The value waiting to be sent, boxed so any value of `T` can wait. */
	#waiting: { readonly value: T } | undefined;

	constructor(how: LatestSaveHow<T, R>) {
		this.#how = how;
	}

	/** Saves `value`, now or once the save under way is answered. */
	save(value: T): void {
		this.#waiting = { value };
		this.#next();
	}

	#next(): void {
		const waiting = this.#waiting;
		if (this.#saving || waiting === undefined) return;
		this.#waiting = undefined;
		this.#saving = true;
		this.#how.busy(true);
		void this.#how.send(waiting.value).then((result) => {
			this.#saving = false;
			this.#how.busy(false);
			this.#how.answered(waiting.value, result, this.#waiting === undefined);
			this.#next();
		});
	}
}
