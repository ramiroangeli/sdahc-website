// Which GitHub repository a read-only check should inspect. No owner is hard-coded: in GitHub Actions it comes from GITHUB_REPOSITORY,
// and on a developer machine it must be named explicitly with --repo owner/name. Nothing is guessed from a git remote.
const SEGMENT = /^[A-Za-z0-9_.-]{1,100}$/;

export const parseRepo = (value) => {
  if (typeof value !== 'string') return null;
  const parts = value.split('/');
  if (parts.length !== 2 || !parts.every((p) => SEGMENT.test(p) && p !== '.' && p !== '..')) return null;
  return value;
};

/** @returns {{ ok: true, repo: string, source: 'flag' | 'actions' } | { ok: false, reason: string }} */
export const resolveRepo = (argv, env) => {
  const i = argv.indexOf('--repo');
  if (i > -1) {
    const repo = parseRepo(argv[i + 1]);
    return repo ? { ok: true, repo, source: 'flag' } : { ok: false, reason: '--repo must be owner/name (letters, digits, . _ - only)' };
  }
  if (env.GITHUB_ACTIONS === 'true') {
    const repo = parseRepo(env.GITHUB_REPOSITORY);
    return repo ? { ok: true, repo, source: 'actions' } : { ok: false, reason: 'GITHUB_REPOSITORY is missing or not owner/name' };
  }
  return { ok: false, reason: 'name the repository explicitly: node scripts/check-readiness.mjs --github --repo owner/name' };
};
