/** What a menu (`Menu.svelte`) offers the items drawn in it. */
import { getContext, setContext } from 'svelte';

const KEY = Symbol('menu');

export interface OpenMenu {
	/** Puts the menu away, with the keyboard back on its button if asked. */
	putAway(focus: boolean): void;
}

export function offerMenu(menu: OpenMenu): void {
	setContext(KEY, menu);
}

/** The menu an item is drawn in. */
export function menuOfItem(): OpenMenu {
	return getContext<OpenMenu>(KEY);
}
