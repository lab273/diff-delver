/**
 * Focus the page hands on as what had it goes, as when a comment box, a reply
 * or a question closes and the keyboard goes back to its line's number or the
 * comment: no move of the reader's, so the outline stays where they have
 * scrolled since (`onFocusIn` on the Delve's page asks `focusHandedOn`). Focus
 * events come while `focus()` runs, so the mark lasts only that long. Here
 * too is whether focus has gone from the page altogether (`focusLost`).
 */
let handing = false;

/** Puts the keyboard on `element`, handed on rather than moved by the reader. */
export function handFocusTo(element: HTMLElement | null | undefined, options?: FocusOptions): void {
	if (element === null || element === undefined) return;
	handing = true;
	try {
		element.focus(options);
	} finally {
		handing = false;
	}
}

/** Whether the focus coming now is handed on by `handFocusTo`. */
export function focusHandedOn(): boolean {
	return handing;
}

/** Whether nothing on the page has focus, as when what had it has gone. */
export function focusLost(): boolean {
	return document.activeElement === null || document.activeElement === document.body;
}
