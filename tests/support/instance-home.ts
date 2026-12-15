/** Give a CLI test a private home and the platform's own default instance folder. */
import { join } from 'node:path';

export function instanceHome(home: string): { HOME: string; XDG_DATA_HOME: string } {
	return { HOME: home, XDG_DATA_HOME: home };
}

export function instanceRoot(home: string): string {
	return process.platform === 'darwin'
		? join(home, 'Library', 'Application Support', 'diff-delver')
		: join(home, 'diff-delver');
}
