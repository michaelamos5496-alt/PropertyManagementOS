#!/usr/bin/env node
/**
 * Vercel "Ignored Build Step". Exit 0 = skip this deployment, 1 = build it.
 *
 * Set FIE_DEPLOY_BRANCH on a Vercel project to the only branch it may
 * deploy (e.g. `pilot` on the pilot project). Pushes to any other branch —
 * including main, where development happens — are then never deployed to
 * that project, so untested changes can't reach pilot testers.
 */
const only = process.env.FIE_DEPLOY_BRANCH;
const branch = process.env.VERCEL_GIT_COMMIT_REF || '';
if (only && branch !== only) {
  console.log(`Skipping: this project deploys only "${only}" (got "${branch}").`);
  process.exit(0);
}
console.log(`Building ${branch || 'this commit'}.`);
process.exit(1);
