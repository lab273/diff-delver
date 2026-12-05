/**
 * The command a newcomer runs in a repository to open its changes, as the home
 * page shows it to copy. It runs the latest GitHub release on a machine with
 * only Node and git (README, "Use it"). With `upgrade` after it, it moves the
 * copy npx keeps to the newest release (`core/cli/upgrade.ts`).
 */
export { RUN_COMMAND, UPGRADE_COMMAND } from '#lib/core/cli/upgrade.ts';
