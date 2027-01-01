// The name of a build. A build of a version's own tagged commit is called "2.6.0"; any other one
// also names its commit, "2.6.0 (1a2b3c4)", or "2.6.0 (1a2b3c4, changed)" with uncommitted changes.
// Otherwise a copy built from newer code looks the same as the public version in a diagnostics report.
import { execFileSync } from 'node:child_process';

/** What ends up in the built extension. */
const SOURCES = ['src', 'tools/build.mjs', 'tools/version-name.mjs', 'package.json'];

/** `root` is the repo's folder. Outside git (a source zip) there's nothing to add. */
export function versionName(version, root) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  try {
    // Sources unpacked inside another repo: that one's commits say nothing about them.
    if (git('rev-parse', '--show-prefix')) return version;
    const commit = git('rev-parse', '--short=7', 'HEAD');
    const changed = git('status', '--porcelain', '--', ...SOURCES) !== '';
    if (!changed && git('tag', '--points-at', 'HEAD').split(/\s+/).includes(`v${version}`)) return version;
    return `${version} (${commit}${changed ? ', changed' : ''})`;
  } catch {
    return version;
  }
}
