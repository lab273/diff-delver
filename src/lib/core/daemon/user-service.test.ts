import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '../absolute-path.tiny.ts';
import { parseServiceUnit, type ServiceUnit } from './service-unit.tiny.ts';
import {
	NO_SERVICE_VARIABLE,
	passedVariables,
	READY_FILE_VARIABLE,
	scopeCommandLine,
	SERVICE_UNIT_VARIABLE,
	serviceCommandLine,
	serviceDescription,
	serviceOwner,
	startWayFor,
	takesExpandEnvironment,
	type StartFacts
} from './user-service.ts';

function unit(text: string): ServiceUnit {
	const parsed = parseServiceUnit(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

function path(text: string): AbsolutePath {
	const parsed = parseAbsolutePath(text);
	if (!parsed.ok) throw new Error(text);
	return parsed.value;
}

describe('the name of a service', () => {
	it('is diff-delver, or diff-delver and an instance’s name', () => {
		expect(parseServiceUnit('diff-delver').ok).toBe(true);
		expect(parseServiceUnit('diff-delver-my-copy2').ok).toBe(true);
		for (const text of [
			'',
			'diff-delver-',
			'diff-delver-Upper',
			'diff-delver-a b',
			'diff-delver.service',
			`diff-delver-${'a'.repeat(33)}`,
			'other'
		]) {
			expect(parseServiceUnit(text).ok).toBe(false);
		}
	});
});

describe('how a daemon is started', () => {
	const service: StartFacts = {
		platform: 'linux',
		variables: {},
		unit: unit('diff-delver'),
		userManager: true
	};

	it('is as a service, for an instance on Linux with a systemd user manager', () => {
		expect(startWayFor(service)).toBe('service');
	});

	it('is in the background without a user manager, elsewhere than Linux, or for a data folder that is no instance', () => {
		expect(startWayFor({ ...service, userManager: false })).toBe('background');
		expect(startWayFor({ ...service, platform: 'darwin' })).toBe('background');
		expect(startWayFor({ ...service, platform: 'win32' })).toBe('background');
		expect(startWayFor({ ...service, unit: undefined })).toBe('background');
	});

	it('is in the background whenever the tests’ guard is set, and only then', () => {
		expect(startWayFor({ ...service, variables: { [NO_SERVICE_VARIABLE]: '1' } })).toBe(
			'background'
		);
		expect(startWayFor({ ...service, variables: { [NO_SERVICE_VARIABLE]: '' } })).toBe('service');
	});
});

describe('what a service is given of the command’s environment', () => {
	it('is what the daemon and what it runs need, by name, and never the ready file, the guard or XDG_DATA_HOME, which it is given', () => {
		expect(
			passedVariables({
				PATH: '/usr/bin',
				HOME: '/home/someone',
				XDG_DATA_HOME: '/data',
				XDG_RUNTIME_DIR: '/run/user/1',
				LANG: 'C.UTF-8',
				LC_TIME: 'C',
				GITHUB_TOKEN: 'secret',
				GH_CONFIG_DIR: '/gh',
				DISPLAY: ':0',
				SSH_AUTH_SOCK: '/agent',
				DIFF_DELVER_INSTANCE: 'mine',
				[READY_FILE_VARIABLE]: '/ready',
				[NO_SERVICE_VARIABLE]: '1',
				GIT_SSH_COMMAND: 'ssh -i key',
				GIT_ASKPASS: '/askpass',
				GIT_CONFIG_GLOBAL: '/gitconfig',
				GIT_CONFIG_COUNT: '1',
				GIT_CONFIG_KEY_0: 'core.sshCommand',
				GIT_CONFIG_VALUE_0: 'ssh',
				DESKTOP_SESSION: 'plasma',
				KDE_FULL_SESSION: 'true',
				GIT_DIR: '/elsewhere/.git',
				EDITOR: 'vi',
				SOME_AGENT_SESSION: 'x',
				'BAD NAME': 'x',
				UNSET: undefined
			})
		).toEqual([
			'DESKTOP_SESSION',
			'DIFF_DELVER_INSTANCE',
			'DISPLAY',
			'GH_CONFIG_DIR',
			'GITHUB_TOKEN',
			'GIT_ASKPASS',
			'GIT_CONFIG_COUNT',
			'GIT_CONFIG_GLOBAL',
			'GIT_CONFIG_KEY_0',
			'GIT_CONFIG_VALUE_0',
			'GIT_SSH_COMMAND',
			'HOME',
			'KDE_FULL_SESSION',
			'LANG',
			'LC_TIME',
			'PATH',
			'SSH_AUTH_SOCK',
			'XDG_RUNTIME_DIR'
		]);
	});
});

describe('the command line that starts a service', () => {
	it('runs the same Node and command, appends to the log, and passes variables by name only', () => {
		const line = serviceCommandLine({
			unit: unit('diff-delver-copy'),
			dataDirectory: path('/home/r/.local/share/diff-delver/instances/copy'),
			node: path('/opt/node/bin/node'),
			entry: path('/opt/diff-delver/bin/diff-delver.js'),
			serveArguments: ['--instance', 'copy'],
			log: path('/data/daemon.log'),
			readyFile: path('/data/daemon-ready.1.json'),
			passed: ['GITHUB_TOKEN', 'PATH'],
			dataHome: path('/home/r/.local/share'),
			expandOption: true
		});
		expect(line).toEqual({
			command: 'systemd-run',
			args: [
				'--user',
				'--unit=diff-delver-copy',
				'--collect',
				'--quiet',
				'--description=diff delver, instance copy, data folder /home/r/.local/share/diff-delver/instances/copy',
				'--property=StandardOutput=append:/data/daemon.log',
				'--property=StandardError=append:/data/daemon.log',
				'--setenv=GITHUB_TOKEN',
				'--setenv=PATH',
				`--setenv=${READY_FILE_VARIABLE}=/data/daemon-ready.1.json`,
				`--setenv=${SERVICE_UNIT_VARIABLE}=diff-delver-copy`,
				'--setenv=XDG_DATA_HOME=/home/r/.local/share',
				'--expand-environment=no',
				'--',
				'/opt/node/bin/node',
				'/opt/diff-delver/bin/diff-delver.js',
				'serve',
				'--instance',
				'copy'
			]
		});
	});
});

describe('a $ in the command a service runs', () => {
	const start = {
		unit: unit('diff-delver'),
		dataDirectory: path('/home/r/.local/share/diff-delver'),
		node: path('/opt/node $HOME/bin/node'),
		entry: path('/srv/${USER}/$$/diff-delver.js'),
		serveArguments: ['--instance', 'default'],
		log: path('/data/daemon.log'),
		readyFile: path('/data/daemon-ready.1.json'),
		passed: [],
		dataHome: path('/home/r/.local/share')
	};
	const command = (expandOption: boolean): readonly string[] => {
		const args = serviceCommandLine({ ...start, expandOption }).args;
		return args.slice(args.indexOf('--'));
	};

	it('is kept as it is by systemd 254 and later, told not to expand variables', () => {
		expect(command(true)).toEqual([
			'--',
			'/opt/node $HOME/bin/node',
			'/srv/${USER}/$$/diff-delver.js',
			'serve',
			'--instance',
			'default'
		]);
	});

	it('is written $$ for an older systemd, which reads it back as $', () => {
		expect(command(false)).toEqual([
			'--',
			'/opt/node $$HOME/bin/node',
			'/srv/$${USER}/$$$$/diff-delver.js',
			'serve',
			'--instance',
			'default'
		]);
		expect(serviceCommandLine({ ...start, expandOption: false }).args).not.toContain(
			'--expand-environment=no'
		);
	});

	it('is known by systemd’s version', () => {
		expect(takesExpandEnvironment('systemd 254 (254.5-1)\n+PAM')).toBe(true);
		expect(takesExpandEnvironment('systemd 257 (257.9)')).toBe(true);
		expect(takesExpandEnvironment('systemd 253 (253.1)')).toBe(false);
		expect(takesExpandEnvironment('not systemd')).toBe(false);
	});
});

describe('which units are diff delver’s', () => {
	it('knows its own by their description, with the data folder each serves, and none it did not start', () => {
		const folder = path('/home/r/.local/share/diff-delver/instances/main');
		expect(serviceDescription(unit('diff-delver'), path('/home/r/.local/share/diff-delver'))).toBe(
			'diff delver, instance default, data folder /home/r/.local/share/diff-delver'
		);
		const main = unit('diff-delver-main');
		expect(serviceOwner(main, folder, serviceDescription(main, folder))).toEqual({ kind: 'ours' });
		// One started from a shell whose default data folder is elsewhere.
		expect(
			serviceOwner(
				main,
				folder,
				'diff delver, instance main, data folder /srv/data/diff-delver/instances/main'
			)
		).toEqual({ kind: 'another-folder', folder: '/srv/data/diff-delver/instances/main' });
		// A unit someone made by hand, with the name an instance would have.
		expect(serviceOwner(main, folder, 'diff delver (main)')).toEqual({ kind: 'theirs' });
		expect(serviceOwner(main, folder, 'diff delver, instance main, data folder ')).toEqual({
			kind: 'theirs'
		});
		expect(serviceOwner(main, folder, 'diff delver, instance other, data folder /x').kind).toBe(
			'theirs'
		);
		expect(serviceOwner(unit('diff-delver'), folder, '')).toEqual({ kind: 'theirs' });
	});
});

describe('the browser of a daemon running as a service', () => {
	it('is opened in a scope of its own, which systemd collects once it ends', () => {
		expect(
			scopeCommandLine('systemd-run', { command: 'xdg-open', args: ['http://127.0.0.1:12321/'] })
		).toEqual({
			command: 'systemd-run',
			args: [
				'--user',
				'--scope',
				'--collect',
				'--quiet',
				'--',
				'xdg-open',
				'http://127.0.0.1:12321/'
			]
		});
	});
});
