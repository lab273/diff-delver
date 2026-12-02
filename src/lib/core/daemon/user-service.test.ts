import { describe, expect, it } from 'vitest';
import { parseAbsolutePath, type AbsolutePath } from '../absolute-path.tiny.ts';
import { parseServiceUnit, type ServiceUnit } from './service-unit.tiny.ts';
import {
	isOurService,
	NO_SERVICE_VARIABLE,
	passedVariables,
	READY_FILE_VARIABLE,
	scopeCommandLine,
	SERVICE_UNIT_VARIABLE,
	serviceCommandLine,
	serviceDescription,
	startWayFor,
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
	it('is what the daemon and what it runs need, by name, and never the ready file or the guard', () => {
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
				EDITOR: 'vi',
				SOME_AGENT_SESSION: 'x',
				'BAD NAME': 'x',
				UNSET: undefined
			})
		).toEqual([
			'DIFF_DELVER_INSTANCE',
			'DISPLAY',
			'GH_CONFIG_DIR',
			'GITHUB_TOKEN',
			'HOME',
			'LANG',
			'LC_TIME',
			'PATH',
			'SSH_AUTH_SOCK',
			'XDG_DATA_HOME',
			'XDG_RUNTIME_DIR'
		]);
	});
});

describe('the command line that starts a service', () => {
	it('runs the same Node and command, appends to the log, and passes variables by name only', () => {
		const line = serviceCommandLine({
			unit: unit('diff-delver-copy'),
			node: path('/opt/node/bin/node'),
			entry: path('/opt/diff-delver/bin/diff-delver.js'),
			serveArguments: ['--instance', 'copy'],
			log: path('/data/daemon.log'),
			readyFile: path('/data/daemon-ready.1.json'),
			passed: ['GITHUB_TOKEN', 'PATH']
		});
		expect(line).toEqual({
			command: 'systemd-run',
			args: [
				'--user',
				'--unit=diff-delver-copy',
				'--collect',
				'--quiet',
				'--description=diff delver, instance copy',
				'--property=StandardOutput=append:/data/daemon.log',
				'--property=StandardError=append:/data/daemon.log',
				'--setenv=GITHUB_TOKEN',
				'--setenv=PATH',
				`--setenv=${READY_FILE_VARIABLE}=/data/daemon-ready.1.json`,
				`--setenv=${SERVICE_UNIT_VARIABLE}=diff-delver-copy`,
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

describe('which units are diff delver’s', () => {
	it('knows its own by their description, and none of a name it did not start', () => {
		expect(serviceDescription(unit('diff-delver'))).toBe('diff delver, instance default');
		expect(isOurService(unit('diff-delver-main'), 'diff delver, instance main')).toBe(true);
		// A unit someone made by hand, with the name an instance would have.
		expect(isOurService(unit('diff-delver-main'), 'diff delver (main)')).toBe(false);
		expect(isOurService(unit('diff-delver-main'), 'diff delver, instance other')).toBe(false);
		expect(isOurService(unit('diff-delver'), '')).toBe(false);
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
