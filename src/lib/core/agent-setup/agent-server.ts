/**
 * How a coding agent is given this diff delver as an MCP server: the command
 * that runs `diff-delver mcp` for the copy that is running and its data folder,
 * so the agent's server reaches the daemon the person's page is served by and
 * not another one.
 *
 * - A release is run as the README runs it, from the newest release's address.
 * - A build that is no release (a clone's, its version marked `-dev`) is run
 *   by the file that started its daemon, `node <clone>/bin/diff-delver.js`:
 *   the release's command would start a different copy, which would replace
 *   the daemon the page is on. Its program is the Node the daemon runs on,
 *   by its whole path: the `node` an agent finds first may be another, such
 *   as an older one under a version manager, which the build would refuse.
 * - A named instance (DESIGN 3.3) is named with `--instance`, and its server
 *   is `diff-delver-<name>`, so it sits beside the default instance's.
 * - A data folder that is not this machine's default is named with
 *   `--data-directory`, or the agent's server would start a second daemon on
 *   the default folder and never see the person's Delves.
 *
 * Three forms, each grounded in what the project itself runs: Claude Code's
 * `claude mcp add` (the README), Codex's `config.toml` entry (the agent trials,
 * `tests/agent-trials/agent-cli.ts`), and the plain command for any other
 * agent's MCP server entry.
 */
import type { AbsolutePath } from '../absolute-path.tiny.ts';
import type { CodeVersion } from '../code-version.tiny.ts';
import type { InstanceName } from '../instance-name.tiny.ts';
import type { Instance } from '../instance.ts';
import { parseMcpServerName, type McpServerName } from './mcp-server-name.tiny.ts';
import { releaseOfCodeVersion } from '../release-version.tiny.ts';
import { shellCommand } from './shell-words.ts';
import { textToCopy, type TextToCopy } from './text-to-copy.tiny.ts';

/** Where the newest release's package is fetched from (README, "Use it"). */
export const RELEASE_ADDRESS =
	'https://github.com/lab273/diff-delver/releases/latest/download/diff-delver.tgz';

/** The name an agent knows the default instance's server by, and the skill's. */
export const SERVER_NAME: McpServerName = serverName('diff-delver');

function serverName(text: string): McpServerName {
	const parsed = parseMcpServerName(text);
	if (!parsed.ok) throw new Error(`No MCP server of diff delver is named ${parsed.error.given}.`);
	return parsed.value;
}

/** Which copy of diff delver is running, as far as running it again goes. */
export type RunningCopy =
	| { readonly kind: 'release' }
	/**
	 * A build that is no release, started by the file `entry` with the Node
	 * program `node`, or with whichever `node` is found first when that is not known.
	 */
	| {
			readonly kind: 'build';
			readonly entry: AbsolutePath;
			readonly node: AbsolutePath | undefined;
	  };

/**
 * The copy a daemon is, from its version and the file its command was run by.
 * A build that cannot say which file that was (only a daemon a test starts in
 * its own process) is given the release's command, the only one there is.
 */
export function copyOf(
	version: CodeVersion,
	entry: AbsolutePath | undefined,
	node: AbsolutePath | undefined
): RunningCopy {
	if (releaseOfCodeVersion(version) !== undefined || entry === undefined) {
		return { kind: 'release' };
	}
	return { kind: 'build', entry, node };
}

export interface AgentServerSetup {
	readonly copy: RunningCopy;
	/** The named instance, or undefined for the default instance and a data folder given by itself. */
	readonly instance: InstanceName | undefined;
	/** The daemon's data folder when it is neither an instance's nor this machine's default, else undefined. */
	readonly dataDirectory: AbsolutePath | undefined;
	/** The person's home folder, which shortens what is pasted into a terminal. */
	readonly home: AbsolutePath | undefined;
}

/** The data folder to name in the command: none when it is the machine's default. */
export function dataDirectoryToName(
	dataDirectory: AbsolutePath,
	machineDefault: AbsolutePath | undefined
): AbsolutePath | undefined {
	return dataDirectory === machineDefault ? undefined : dataDirectory;
}

/**
 * The instance or data folder to name, from where a command keeps its data:
 * a named instance by its name, the default instance by nothing, and a data
 * folder given by itself by its path unless it is the machine's default.
 */
export function namedIn(
	where: { readonly dataDirectory: AbsolutePath; readonly instance: Instance | undefined },
	machineDefault: AbsolutePath | undefined
): Pick<AgentServerSetup, 'instance' | 'dataDirectory'> {
	if (where.instance?.kind === 'named')
		return { instance: where.instance.name, dataDirectory: undefined };
	if (where.instance?.kind === 'default') return { instance: undefined, dataDirectory: undefined };
	return {
		instance: undefined,
		dataDirectory: dataDirectoryToName(where.dataDirectory, machineDefault)
	};
}

/** The name an agent knows this instance's server by: `diff-delver`, or `diff-delver-<name>`. */
export function serverNameOf(setup: Pick<AgentServerSetup, 'instance'>): McpServerName {
	return setup.instance === undefined
		? SERVER_NAME
		: serverName(`${SERVER_NAME}-${setup.instance}`);
}

/** A command of this copy on its data folder, its program and arguments each exact. */
export function commandWords(
	setup: AgentServerSetup,
	command: 'mcp' | 'setup'
): readonly [string, ...string[]] {
	const data =
		setup.instance !== undefined
			? ['--instance', setup.instance]
			: setup.dataDirectory === undefined
				? []
				: ['--data-directory', setup.dataDirectory];
	switch (setup.copy.kind) {
		case 'release':
			return ['npx', '--yes', RELEASE_ADDRESS, command, ...data];
		case 'build':
			return [setup.copy.node ?? 'node', setup.copy.entry, command, ...data];
	}
}

/** The program an MCP server entry runs, and its arguments, each exact. */
export function serverWords(setup: AgentServerSetup): readonly [string, ...string[]] {
	return commandWords(setup, 'mcp');
}

/**
 * `diff-delver setup` for this copy, for a terminal: it connects every agent
 * it finds to this same copy and data folder (`setup` in the command).
 */
export function setupCommand(setup: AgentServerSetup, undo = false): TextToCopy {
	return textToCopy(
		shellCommand([...commandWords(setup, 'setup'), ...(undo ? ['--undo'] : [])], setup.home)
	);
}

/**
 * For Claude Code: the command that adds the server, for a terminal. It adds it
 * for the person (`--scope user`), so it is there in whichever folder they
 * start Claude Code; without it, it would be there only in the folder the
 * command was run in.
 */
export function claudeCodeCommand(setup: AgentServerSetup): TextToCopy {
	return textToCopy(
		shellCommand(
			['claude', 'mcp', 'add', '--scope', 'user', serverNameOf(setup), '--', ...serverWords(setup)],
			setup.home
		)
	);
}

/** A TOML basic string, which escapes as JSON does for any text a path can hold. */
function toml(value: string): string {
	return JSON.stringify(value).replaceAll('\u007f', '\\u007F');
}

/** For Codex: the server's entry in its `config.toml`. Nothing there is read by a shell, so paths are whole. */
export function codexConfigEntry(setup: AgentServerSetup): TextToCopy {
	const [command, ...args] = serverWords(setup);
	return textToCopy(
		[
			`[mcp_servers.${serverNameOf(setup)}]`,
			`command = ${toml(command)}`,
			`args = [${args.map(toml).join(', ')}]`
		].join('\n')
	);
}

/**
 * For any other agent: the command its MCP server entry runs, quoted as a
 * shell would need it and with every path whole, since most settings files are
 * not read by a shell.
 */
export function plainServerCommand(setup: AgentServerSetup): TextToCopy {
	return textToCopy(shellCommand(serverWords(setup), undefined));
}
