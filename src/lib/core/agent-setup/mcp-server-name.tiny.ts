import { err, ok, type Result } from '../result.ts';
import type { Tiny } from '../tiny.ts';

/**
 * The name an agent knows one instance's MCP server by (DESIGN 3.3, 7.3):
 * `diff-delver` for the default instance, and `diff-delver-<name>` for a named
 * one, as setup writes it in an agent's settings and Codex's `config.toml`.
 */
export type McpServerName = Tiny<string, 'McpServerName'>;

export interface InvalidMcpServerName {
	readonly kind: 'InvalidMcpServerName';
	readonly given: string;
}

const NAME = /^diff-delver(?:-[a-z0-9-]{1,32})?$/;

export function parseMcpServerName(given: string): Result<McpServerName, InvalidMcpServerName> {
	return NAME.test(given)
		? ok(given as McpServerName)
		: err({ kind: 'InvalidMcpServerName', given });
}
