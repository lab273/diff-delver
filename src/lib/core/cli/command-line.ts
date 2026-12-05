/**
 * The `diff-delver` command line (DESIGN 3), read into what to do. Nothing here
 * asks a question: a command that cannot be read says what was wrong and how to
 * see what the command can do.
 */
import { INSTANCE_NAMES, INSTANCE_VARIABLE, parseInstance, type Instance } from '../instance.ts';
import type { InstanceName } from '../instance-name.tiny.ts';
import { INSTANCES_COMMAND, REMOVE_INSTANCES_COMMAND } from '../instance-list.ts';
import { err, ok, type Result } from '../result.ts';
import { reviewerMessage, type ReviewerMessage } from '../reviewer-message.tiny.ts';
import { parseGitSourceSpec } from '../sources/git-source-spec.ts';
import { describeInvalidSource, parseSourceSpec, type SourceSpec } from '../sources/source-spec.ts';

export type Command =
	/** No command: open what is most likely to be reviewed in this folder. */
	| { readonly kind: 'start' }
	/** One source, as `parseSourceSpec` reads it: a git source or a pull request's address. */
	| { readonly kind: 'open'; readonly source: SourceSpec }
	/** The choose page: commits or a whole branch of this folder's repository to review. */
	| { readonly kind: 'choose' }
	/** The daemon, in the foreground, until it is stopped. */
	| { readonly kind: 'serve' }
	/** Stops the daemon of the data folder. */
	| { readonly kind: 'stop' }
	/** The stdio MCP shim coding agents launch (DESIGN 3). */
	| { readonly kind: 'mcp' }
	/** Connects the coding agents on this machine to this copy, or with `undo` takes that out (DESIGN 3). */
	| { readonly kind: 'setup'; readonly undo: boolean }
	/** Says whether diff delver is on the person's tailnet, or with `off` turns that off (DESIGN 9.2). */
	| { readonly kind: 'tailscale'; readonly off: boolean }
	/** Lists the instances of this machine (DESIGN 3.3). */
	| { readonly kind: 'instances' }
	/** Stops these named instances' daemons and deletes their data folders (DESIGN 3.3). */
	| { readonly kind: 'remove-instances'; readonly names: readonly InstanceName[] }
	/** Moves the copy npx keeps to the newest release (`upgrade.ts`). */
	| { readonly kind: 'upgrade' }
	| { readonly kind: 'help' }
	| { readonly kind: 'version' };

export interface Invocation {
	readonly command: Command;
	/** Print the address instead of opening a browser. */
	readonly noOpen: boolean;
	/** The data folder as given, relative to the folder the command runs in, or undefined for the default. */
	readonly dataDirectory: string | undefined;
	/** The instance `--instance` names (DESIGN 3.3), or undefined when it is not given. */
	readonly instance: Instance | undefined;
	/** Serve on the person's tailnet too, from now on (`--tailscale`, DESIGN 9.2). */
	readonly tailscale: boolean;
}

/** What the command that says whether diff delver is on the tailnet is called, as pages and messages name it. */
export const TAILSCALE_COMMAND = 'diff-delver tailscale';

/** The environment variable that names the data folder, when `--data-directory` is not given. */
export const DATA_DIRECTORY_VARIABLE = 'DIFF_DELVER_DATA_DIRECTORY';

export type CommandLineError =
	| { readonly kind: 'UnknownCommand'; readonly word: string }
	| { readonly kind: 'UnknownOption'; readonly option: string }
	| { readonly kind: 'MissingSource' }
	/** A word after a command that takes none, or one more than `open` takes. */
	| {
			readonly kind: 'ExtraArgument';
			readonly command: (typeof COMMANDS)[number];
			readonly argument: string;
	  }
	| { readonly kind: 'MissingOptionValue'; readonly option: string }
	/** `--instance` with what is no instance's name. */
	| { readonly kind: 'InvalidInstance'; readonly given: string }
	| { readonly kind: 'InstanceWithDataDirectory' }
	/** `--undo` with a command other than setup. */
	| { readonly kind: 'UndoWithoutSetup' }
	/** `--tailscale` with a command that opens nothing. */
	| { readonly kind: 'TailscaleNotHere'; readonly command: (typeof COMMANDS)[number] }
	/** `instances remove` with no names after it. */
	| { readonly kind: 'MissingInstanceName' }
	/** `instances remove default`: the default instance is never removed. */
	| { readonly kind: 'RemoveDefaultInstance' }
	/** `instances` with `--instance` or `--data-directory`: it is about every instance. */
	| { readonly kind: 'InstancesTakeNoInstance' }
	| {
			readonly kind: 'InvalidSource';
			readonly message: ReviewerMessage;
	  };

const COMMANDS = [
	'open',
	'choose',
	'serve',
	'stop',
	'mcp',
	'setup',
	'tailscale',
	'instances',
	'upgrade',
	'help',
	'version'
] as const;

/** Reads the arguments after the program's name. */
export function parseCommandLine(args: readonly string[]): Result<Invocation, CommandLineError> {
	let noOpen = false;
	let dataDirectory: string | undefined;
	let instanceGiven: string | undefined;
	let help = false;
	let version = false;
	let undo = false;
	let tailscale = false;
	const words: string[] = [];
	let onlyWords = false;
	for (let i = 0; i < args.length; i += 1) {
		const arg = args[i] ?? '';
		if (onlyWords || !arg.startsWith('-') || arg === '-') {
			words.push(arg);
			continue;
		}
		if (arg === '--') {
			onlyWords = true;
			continue;
		}
		if (arg === '--no-open') {
			noOpen = true;
		} else if (arg === '--help' || arg === '-h') {
			help = true;
		} else if (arg === '--version' || arg === '-v') {
			version = true;
		} else if (arg === '--undo') {
			undo = true;
		} else if (arg === '--tailscale') {
			tailscale = true;
		} else if (arg === '--data-directory') {
			const next = args[i + 1];
			if (next === undefined || next === '') {
				return err({ kind: 'MissingOptionValue', option: arg });
			}
			dataDirectory = next;
			i += 1;
		} else if (arg.startsWith('--data-directory=')) {
			const given = arg.slice('--data-directory='.length);
			if (given === '') return err({ kind: 'MissingOptionValue', option: '--data-directory' });
			dataDirectory = given;
		} else if (arg === '--instance') {
			const next = args[i + 1];
			if (next === undefined || next === '') {
				return err({ kind: 'MissingOptionValue', option: arg });
			}
			instanceGiven = next;
			i += 1;
		} else if (arg.startsWith('--instance=')) {
			const given = arg.slice('--instance='.length);
			if (given === '') return err({ kind: 'MissingOptionValue', option: '--instance' });
			instanceGiven = given;
		} else if (words[0] === 'open' && words.length === 1 && parseGitSourceSpec(arg).ok) {
			// `diff-delver open --staged`: a source that looks like an option.
			words.push(arg);
		} else {
			return err({ kind: 'UnknownOption', option: arg });
		}
	}
	let instance: Instance | undefined;
	if (instanceGiven !== undefined) {
		const parsed = parseInstance(instanceGiven);
		if (!parsed.ok) return err({ kind: 'InvalidInstance', given: instanceGiven });
		if (dataDirectory !== undefined) return err({ kind: 'InstanceWithDataDirectory' });
		instance = parsed.value;
	}
	const done = (command: Command): Result<Invocation, CommandLineError> =>
		ok({ command, noOpen, dataDirectory, instance, tailscale });
	if (help) return done({ kind: 'help' });
	if (version) return done({ kind: 'version' });

	const [first, ...rest] = words;
	if (first === undefined) return done({ kind: 'start' });
	const known = COMMANDS.find((name) => name === first);
	if (known === undefined) return err({ kind: 'UnknownCommand', word: first });
	if (undo && known !== 'setup') return err({ kind: 'UndoWithoutSetup' });
	// Only what opens something turns the tailnet on as it does so.
	if (tailscale && known !== 'open' && known !== 'choose') {
		return err({ kind: 'TailscaleNotHere', command: known });
	}
	switch (known) {
		case 'open': {
			const [source, ...extra] = rest;
			if (source === undefined) return err({ kind: 'MissingSource' });
			if (extra[0] !== undefined) {
				return err({ kind: 'ExtraArgument', command: known, argument: extra[0] });
			}
			const spec = parseSourceSpec(source);
			if (!spec.ok) {
				return err({ kind: 'InvalidSource', message: describeInvalidSource(spec.error) });
			}
			return done({ kind: 'open', source: spec.value });
		}
		case 'setup':
			if (rest[0] !== undefined) {
				return err({ kind: 'ExtraArgument', command: known, argument: rest[0] });
			}
			return done({ kind: 'setup', undo });
		case 'tailscale': {
			const [word, ...extra] = rest;
			const argument = word !== undefined && word !== 'off' ? word : extra[0];
			if (argument !== undefined) return err({ kind: 'ExtraArgument', command: known, argument });
			return done({ kind: 'tailscale', off: word === 'off' });
		}
		case 'instances':
			if (instanceGiven !== undefined || dataDirectory !== undefined) {
				return err({ kind: 'InstancesTakeNoInstance' });
			}
			return parseInstancesCommand(rest, done);
		case 'choose':
		case 'serve':
		case 'stop':
		case 'mcp':
		case 'upgrade':
		case 'help':
		case 'version': {
			if (rest[0] !== undefined) {
				return err({ kind: 'ExtraArgument', command: known, argument: rest[0] });
			}
			return done({ kind: known });
		}
	}
}

/** `instances`, and `instances remove <name>...`, from the words after `instances`. */
function parseInstancesCommand(
	rest: readonly string[],
	done: (command: Command) => Result<Invocation, CommandLineError>
): Result<Invocation, CommandLineError> {
	const [word, ...given] = rest;
	if (word === undefined) return done({ kind: 'instances' });
	if (word !== 'remove')
		return err({ kind: 'ExtraArgument', command: 'instances', argument: word });
	if (given.length === 0) return err({ kind: 'MissingInstanceName' });
	const names: InstanceName[] = [];
	for (const text of given) {
		const instance = parseInstance(text);
		if (!instance.ok) return err({ kind: 'InvalidInstance', given: text });
		if (instance.value.kind === 'default') return err({ kind: 'RemoveDefaultInstance' });
		if (!names.includes(instance.value.name)) names.push(instance.value.name);
	}
	return done({ kind: 'remove-instances', names });
}

const SEE_HELP = 'Run diff-delver --help to see what it can do.';

/** What a word too many after a command means, said of that command. */
function describeExtraArgument(command: (typeof COMMANDS)[number], argument: string): string {
	switch (command) {
		case 'open':
			return `diff delver did not expect "${argument}" there. To open a range, write it as one word, such as main...feature-x. ${SEE_HELP}`;
		case 'choose':
			return `diff-delver choose did not expect "${argument}" after it: it takes nothing. It shows the branches and commits of the repository whose folder you run it in, so change to that folder first. To open a commit or a range directly, use diff-delver open.`;
		case 'tailscale':
			return `${TAILSCALE_COMMAND} did not expect "${argument}" after it: it takes nothing, to say whether diff delver is on your tailnet, or off, to stop serving it there. To turn it on, run diff-delver --tailscale.`;
		case 'instances':
			return `${INSTANCES_COMMAND} did not expect "${argument}" after it: it takes nothing, to list the instances, or remove and their names, to remove them, such as ${REMOVE_INSTANCES_COMMAND} my-copy.`;
		case 'serve':
		case 'stop':
		case 'mcp':
		case 'setup':
		case 'upgrade':
		case 'help':
		case 'version':
			return `diff-delver ${command} did not expect "${argument}" after it: it takes nothing. ${SEE_HELP}`;
	}
}

/** What was wrong with the command line, and what to do next. */
export function describeCommandLineError(error: CommandLineError): ReviewerMessage {
	switch (error.kind) {
		case 'UnknownCommand':
			return reviewerMessage(
				`diff delver has no command "${error.word}". To review a commit or a range, run diff-delver open ${error.word}. ${SEE_HELP}`
			);
		case 'UnknownOption':
			return reviewerMessage(`diff delver has no option ${error.option}. ${SEE_HELP}`);
		case 'MissingSource':
			return reviewerMessage(
				'diff-delver open needs what to open: a commit (such as HEAD), two branches to compare (such as main...feature-x), staged, working-tree, or a pull request’s address on GitHub.'
			);
		case 'ExtraArgument':
			return reviewerMessage(describeExtraArgument(error.command, error.argument));
		case 'MissingOptionValue':
			return reviewerMessage(
				error.option === '--instance'
					? '--instance needs a name after it, such as --instance my-copy, or default for the default instance.'
					: `${error.option} needs a folder after it, such as ${error.option} ~/diff-delver-data.`
			);
		case 'InvalidInstance':
			return reviewerMessage(`"${error.given}" is no instance’s name. ${INSTANCE_NAMES}`);
		case 'InstanceWithDataDirectory':
			return reviewerMessage(
				'--instance and --data-directory each choose where diff delver keeps its data, so give one or the other, not both.'
			);
		case 'UndoWithoutSetup':
			return reviewerMessage(
				`--undo goes with diff-delver setup: diff-delver setup --undo takes out what setup put in. ${SEE_HELP}`
			);
		case 'TailscaleNotHere':
			return reviewerMessage(
				error.command === 'mcp'
					? 'diff-delver mcp never takes --tailscale, since agents run beside diff delver. To serve diff delver on your tailnet, run diff-delver --tailscale in a terminal.'
					: `--tailscale goes with diff-delver alone, or with a command that opens something, such as diff-delver open HEAD --tailscale. To see whether diff delver is on your tailnet, run ${TAILSCALE_COMMAND}.`
			);
		case 'MissingInstanceName':
			return reviewerMessage(
				`${REMOVE_INSTANCES_COMMAND} needs the names of the instances to remove, such as ${REMOVE_INSTANCES_COMMAND} my-copy. ${INSTANCES_COMMAND} lists them.`
			);
		case 'RemoveDefaultInstance':
			return reviewerMessage(
				`${REMOVE_INSTANCES_COMMAND} never removes the default instance, which holds your own Delves. Name only the instances to remove; ${INSTANCES_COMMAND} lists them.`
			);
		case 'InstancesTakeNoInstance':
			return reviewerMessage(
				`${INSTANCES_COMMAND} works on every instance of this machine, so it takes no --instance or --data-directory. To remove one, name it, such as ${REMOVE_INSTANCES_COMMAND} my-copy.`
			);
		case 'InvalidSource':
			return error.message;
	}
}

/** What `diff-delver --help` prints. */
export const HELP_TEXT = `diff delver: review a diff, sorted into sections by an agent or by hand.

Usage:
  diff-delver                 Open the changes in this repository that are most
                              likely to be reviewed, in your browser.
  diff-delver open <source>   Open a Delve for working-tree (uncommitted changes),
                              staged, a commit such as HEAD or abc1234, two
                              branches to compare, such as main...feature-x, or
                              a pull request on GitHub by its address, run in a
                              clone of its repository.
  diff-delver choose          Choose commits, or a whole branch, to review: shows
                              this repository's branches and commits, with their
                              sizes and when they were made, in your browser.
  diff-delver serve           Run diff delver in this terminal until Ctrl+C.
  diff-delver stop            Stop diff delver if it is running.
  diff-delver setup           Connect the coding agents on this machine, Claude
                              Code and Codex, to diff delver: adds its MCP
                              server and its skill to each one it finds, and
                              says what it did. Run it once. With --undo, takes
                              out what it put in.
  diff-delver tailscale       Say whether diff delver is served on your tailnet
                              too, and its address there. With off, stop
                              serving it there.
  diff-delver instances       List the instances of diff delver on this
                              machine: whether each is running, what it takes
                              on disk and which copy of diff delver ran it.
  diff-delver instances remove <name>...
                              Stop those instances and delete their data.
  diff-delver upgrade         Move to the newest release: removes the copy npx
                              keeps and has npx download the newest one, which
                              the next diff-delver command runs. Any other copy,
                              such as a clone's build, is left as it is, with
                              what to do instead.
  diff-delver mcp             For coding agents: an MCP server on standard input
                              and output, which lets an agent sort the diff into
                              sections for you. diff-delver setup adds it to your
                              agents; for another agent, add an MCP server that
                              runs this command. It starts diff delver if needed
                              and opens each Delve the agent makes in your
                              browser, unless given --no-open.

Options:
  --no-open                   Print the address instead of opening a browser.
                              The address works once.
  --tailscale                 Serve diff delver on your Tailscale network, your
                              tailnet, too, from now on, so your other devices
                              can open it. With diff-delver alone or a command
                              that opens something.
  --instance <name>           Use a diff delver of its own, apart from your
                              usual one, with its own data and address: run
                              the same command with the same name to come back
                              to it. Names are lower-case letters, digits and
                              hyphens; default is the usual one. The
                              ${INSTANCE_VARIABLE} environment variable does
                              the same.
  --data-directory <folder>   Keep diff delver's data in this folder. The
                              ${DATA_DIRECTORY_VARIABLE} environment variable does
                              the same.
  --help, -h                  Show this help.
  --version, -v               Show which version this is.

diff delver never writes to the repository you review.`;
