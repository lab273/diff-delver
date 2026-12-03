import { describe, expect, it } from 'vitest';
import { describeTailnetRefusal } from '../daemon/tailnet-gate.ts';
import { INSTANCES_COMMAND, REMOVE_INSTANCES_COMMAND } from '../instance-list.ts';
import {
	describeCommandLineError,
	HELP_TEXT,
	parseCommandLine,
	TAILSCALE_COMMAND
} from './command-line.ts';

describe('the command line', () => {
	it('opens what is most likely to be reviewed with no arguments', () => {
		expect(parseCommandLine([])).toEqual({
			ok: true,
			value: {
				command: { kind: 'start' },
				noOpen: false,
				dataDirectory: undefined,
				tailscale: false
			}
		});
	});

	it('reads open with each kind of source', () => {
		expect(parseCommandLine(['open', 'staged'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'open', source: { kind: 'staged' } } }
		});
		expect(parseCommandLine(['open', '--staged'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'open', source: { kind: 'staged' } } }
		});
		expect(parseCommandLine(['open', 'main...feature-x', '--no-open'])).toMatchObject({
			ok: true,
			value: {
				command: { kind: 'open', source: { kind: 'range', from: 'main', to: 'feature-x' } },
				noOpen: true
			}
		});
		expect(parseCommandLine(['choose', '--no-open'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'choose' }, noOpen: true }
		});
		expect(parseCommandLine(['choose', 'main'])).toMatchObject({
			ok: false,
			error: { kind: 'ExtraArgument', command: 'choose', argument: 'main' }
		});
		expect(parseCommandLine(['open', 'HEAD'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'open', source: { kind: 'commit', revision: 'HEAD' } } }
		});
		expect(parseCommandLine(['open', 'https://github.com/acme/shop/pull/7/files'])).toMatchObject({
			ok: true,
			value: {
				command: {
					kind: 'open',
					source: { kind: 'pull-request', pullRequest: { number: 7 } }
				}
			}
		});
	});

	it('says what an address that is not a pull request on GitHub should be', () => {
		const read = parseCommandLine(['open', 'https://example.com/acme/shop/pull/7']);
		expect(read.ok).toBe(false);
		if (read.ok) return;
		expect(describeCommandLineError(read.error)).toContain('github.com only');
	});

	it('reads the data folder in both spellings', () => {
		expect(parseCommandLine(['--data-directory', 'here', 'serve'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'serve' }, dataDirectory: 'here' }
		});
		expect(parseCommandLine(['stop', '--data-directory=/data'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'stop' }, dataDirectory: '/data' }
		});
	});

	it('reads the instance in both spellings, default among them, and never beside a data folder', () => {
		expect(parseCommandLine(['--instance', 'my-copy', 'serve'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'serve' }, instance: { kind: 'named', name: 'my-copy' } }
		});
		expect(parseCommandLine(['mcp', '--instance=default'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'mcp' }, instance: { kind: 'default' } }
		});
		const said = (args: readonly string[]): string => {
			const read = parseCommandLine(args);
			return read.ok ? '' : describeCommandLineError(read.error);
		};
		expect(said(['--instance', 'My Copy'])).toBe(
			'"My Copy" is no instance’s name. An instance’s name is lower-case letters, digits and hyphens, at most 32 of them, or default for the default instance.'
		);
		expect(said(['--instance'])).toBe(
			'--instance needs a name after it, such as --instance my-copy, or default for the default instance.'
		);
		expect(said(['--instance', 'a', '--data-directory', '/data'])).toBe(
			'--instance and --data-directory each choose where diff delver keeps its data, so give one or the other, not both.'
		);
	});

	it('reads mcp, the shim agents start, with its options', () => {
		expect(parseCommandLine(['mcp', '--no-open', '--data-directory', '/data'])).toEqual({
			ok: true,
			value: {
				command: { kind: 'mcp' },
				noOpen: true,
				dataDirectory: '/data',
				instance: undefined,
				tailscale: false
			}
		});
		expect(parseCommandLine(['mcp', 'extra']).ok).toBe(false);
		expect(HELP_TEXT).toMatch(/diff-delver mcp {13}For coding agents: an MCP server/);
	});

	it('shows help and the version before anything else', () => {
		expect(parseCommandLine(['open', 'HEAD', '--help'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'help' } }
		});
		expect(parseCommandLine(['-v'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'version' } }
		});
		expect(parseCommandLine(['help'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'help' } }
		});
	});

	it.each([
		[['frobnicate'], 'UnknownCommand', /no command "frobnicate"/],
		[['--colour'], 'UnknownOption', /no option --colour/],
		[['open'], 'MissingSource', /needs what to open/],
		[['open', 'main', 'feature'], 'ExtraArgument', /did not expect "feature"/],
		[['serve', 'now'], 'ExtraArgument', /^diff-delver serve did not expect "now" after it/],
		[
			['choose', '../shop'],
			'ExtraArgument',
			/^diff-delver choose did not expect "\.\.\/shop" after it: it takes nothing\. It shows the branches and commits of the repository whose folder you run it in/
		],
		[['--data-directory'], 'MissingOptionValue', /needs a folder/],
		[['--data-directory='], 'MissingOptionValue', /needs a folder/],
		[['open', ' main ... x '], 'InvalidSource', /./]
	])('says what is wrong with %j', (args, kind, message) => {
		const parsed = parseCommandLine(args);
		expect(parsed).toMatchObject({ ok: false, error: { kind } });
		if (!parsed.ok) expect(describeCommandLineError(parsed.error)).toMatch(message);
	});

	it('takes everything after -- as words', () => {
		expect(parseCommandLine(['open', '--', '-weird'])).toMatchObject({ ok: false });
		expect(parseCommandLine(['--', 'serve'])).toMatchObject({
			ok: true,
			value: { command: { kind: 'serve' } }
		});
	});

	it('has help that names every command and option', () => {
		for (const word of [
			'open',
			'serve',
			'stop',
			'--no-open',
			'--data-directory',
			'--instance',
			'DIFF_DELVER_INSTANCE',
			'--help',
			'--version'
		]) {
			expect(HELP_TEXT).toContain(word);
		}
	});

	describe('serving on the tailnet', () => {
		it('takes --tailscale alone or with a command that opens something', () => {
			expect(parseCommandLine(['--tailscale'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'start' }, tailscale: true }
			});
			expect(parseCommandLine(['open', 'HEAD', '--tailscale'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'open' }, tailscale: true }
			});
			expect(parseCommandLine(['--tailscale', 'choose'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'choose' }, tailscale: true }
			});
			for (const command of ['mcp', 'serve', 'stop', 'setup', 'tailscale']) {
				const read = parseCommandLine([command, '--tailscale']);
				expect(read, command).toMatchObject({
					ok: false,
					error: { kind: 'TailscaleNotHere', command }
				});
				if (read.ok) continue;
				expect(describeCommandLineError(read.error)).toContain(
					command === 'mcp' ? 'never takes --tailscale' : TAILSCALE_COMMAND
				);
			}
		});

		it('says where it stands with diff-delver tailscale, and stops with off', () => {
			expect(parseCommandLine(['tailscale'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'tailscale', off: false } }
			});
			expect(parseCommandLine(['tailscale', 'off'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'tailscale', off: true } }
			});
			for (const extra of [['on'], ['off', 'now']]) {
				const read = parseCommandLine(['tailscale', ...extra]);
				expect(read).toMatchObject({ ok: false, error: { kind: 'ExtraArgument' } });
				if (read.ok) continue;
				expect(describeCommandLineError(read.error)).toContain('diff-delver --tailscale');
			}
			expect(HELP_TEXT).toContain('--tailscale');
			expect(HELP_TEXT).toContain(TAILSCALE_COMMAND);
		});

		it('is the command the tailnet’s refusals name', () => {
			const [program, ...args] = TAILSCALE_COMMAND.split(' ');
			expect(program).toBe('diff-delver');
			expect(parseCommandLine(args)).toMatchObject({
				ok: true,
				value: { command: { kind: 'tailscale', off: false } }
			});
			expect(describeTailnetRefusal('wrong-host').message).toContain(TAILSCALE_COMMAND);
			expect(describeTailnetRefusal('not-serving').message).toContain(TAILSCALE_COMMAND);
		});
	});

	describe('instances', () => {
		it('lists them, and removes named ones, each once', () => {
			expect(parseCommandLine(['instances'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'instances' } }
			});
			expect(parseCommandLine(['instances', 'remove', 'a-1', 'b', 'a-1'])).toMatchObject({
				ok: true,
				value: { command: { kind: 'remove-instances', names: ['a-1', 'b'] } }
			});
			for (const [program, ...args] of [
				INSTANCES_COMMAND.split(' '),
				`${REMOVE_INSTANCES_COMMAND} x`.split(' ')
			]) {
				expect(program).toBe('diff-delver');
				expect(parseCommandLine(args).ok).toBe(true);
			}
			expect(HELP_TEXT).toContain(INSTANCES_COMMAND);
			expect(HELP_TEXT).toContain(REMOVE_INSTANCES_COMMAND);
		});

		it.each([
			[['instances', 'list'], 'ExtraArgument', /^diff-delver instances did not expect "list"/],
			[['instances', 'remove'], 'MissingInstanceName', /needs the names of the instances/],
			[
				['instances', 'remove', 'x', 'default'],
				'RemoveDefaultInstance',
				/never removes the default/
			],
			[['instances', 'remove', '..'], 'InvalidInstance', /"\.\." is no instance’s name/],
			[['instances', 'remove', 'a/b'], 'InvalidInstance', /"a\/b" is no instance’s name/],
			[['instances', '--instance', 'x'], 'InstancesTakeNoInstance', /takes no --instance/],
			[['instances', '--data-directory', '/x'], 'InstancesTakeNoInstance', /takes no --instance/]
		])('says what is wrong with %j', (args, kind, message) => {
			const parsed = parseCommandLine(args);
			expect(parsed).toMatchObject({ ok: false, error: { kind } });
			if (!parsed.ok) expect(describeCommandLineError(parsed.error)).toMatch(message);
		});
	});
});
