import type { Tiny } from '../tiny.ts';

/**
 * The `tailscale` command the daemon runs (DESIGN 9.2): a name found on `PATH`,
 * as the machine's is, or a path, as a test gives its stand-in's. Any text is
 * valid; the type records what the text is for.
 */
export type TailscaleCommand = Tiny<string, 'TailscaleCommand'>;

export function tailscaleCommand(text: string): TailscaleCommand {
	return text as TailscaleCommand;
}

/** The machine's own: `tailscale` on `PATH`. */
export const MACHINE_TAILSCALE: TailscaleCommand = tailscaleCommand('tailscale');
