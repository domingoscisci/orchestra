# 0007-approved-v0.0.2-publication-prep

- Status: In Progress — preparing the authorized PR and candidate CI run.
- Owner: Team Lead
- Created: 2026-12-01
- Related plans: 0005, 0006

## Steps

- [x] Compare the current worktree and branch with `main`; preserve existing edits.
- [x] Review the repository, extension package, assets, and publication boundary.
- [x] Audit security and privacy risks in the release candidate.
- [x] Verify documentation and version claims for v0.0.2; correct confirmed gaps.
- [x] Verify Linux and Windows CI configuration and execution evidence.
- [x] Prepare a fact-checked, colloquial Discord announcement draft.
- [x] Run final local checks and consolidate release-readiness evidence.
- [ ] Create a clean PR from `origin/main`, exclude design mockups, and verify
      candidate CI on the PR commit. Remove the two inherited previews from
      the resulting tree but preserve history.

## Objective

Prepare the current Orchestra worktree for a v0.0.2 publication decision.
Reconcile branch changes with `main`, review what belongs in the repository
versus the extension package, check documentation and security, establish
build/test evidence for the existing platform profile, and prepare (but do not
publish) a Discord announcement.

## Approved scope and constraints

- PR #1 is already merged into `main`; compare the current branch and worktree
  with `main`, not with the PR.
- GitHub confirms PR #1 merged at `aaf08bf09ffba398bebfa77bb2f352602801039f`.
  The local `origin/main` ref matches that merge commit; `f6b0e86` is the
  additional mockup commit on the current branch/local `main`.
- The owner subsequently authorized creating the v0.0.2 PR, including the
  necessary commit and push. Build the PR from `origin/main` in a separate
  worktree so the existing branch and working tree stay intact and the
  non-distributable `_docs/design/` commit is not in the PR history.
- The owner chose to remove the two inherited design previews
  (`_docs/design/team-setup-panel.html` and `.png`) from the PR's resulting
  tree while preserving their existing Git history. Do not rewrite history or
  force-push `main`.
- The baseline report found 9 modified tracked files and 12 untracked paths.
  Changes overlap README, panel, plugin, source, and tests; preserve them.
  `panel/main.js` was verified against `panel/main.ts` and regenerated. The
  untracked README assets and design media were reviewed together.
- The publication inventory found five README-referenced files under
  `assets/readme/`; retain them in the GitHub repository. Unreferenced
  `_docs/design/` mockups, screenshots, and video are not distribution
  artifacts. `.DS_Store`, `/spike/`, and local/team state are excluded.
  Confirm actual extension-package contents with the final package check.
- Security review by ASE and independent CR1 review found no demonstrated
  exploitable vulnerability. Both identified a low-severity ambiguity in
  `resolveTeamAgent`: a colliding normalized ID/name alias can select the
  first eligible agent. The fix now rejects ambiguous matches; focused roster
  and activation tests pass. CR1 found the old resolver in the pre-build
  `plugin/index.js`; the bundle has since been regenerated and independently
  reviewed. The finding is closed for the current candidate.
- README-related media in `assets/` may be required by the repository README.
  Keep it distinct from design mockups and recordings.
- Mockups, screenshots, and video are not distribution artifacts. Classify
  repository-publication and extension-package inclusion separately.
- Use the existing standard platform profile. The checked-in CI currently
  defines Linux (`ubuntu-24.04`) and Windows (`windows-2022`), not macOS.
- Linux CI runs tests, extension build, bundle parity, and package check.
  Windows CI runs tests, SQLite availability, and package check; it does not
  build and compare bundles.
- Configured CI jobs are not evidence that a workflow run passed. Record the
  actual run status and commit SHA.
- CI run 46436221695 passed all jobs on merged `main` SHA
  `aaf08bf09ffba398bebfa77bb2f352602801039f`. No run exists for candidate
  `f6b0e86f58c6fec209c731eb81e4bad0173d7636`; candidate CI is still a release
  gate and needs a separately authorized push/PR or equivalent runner. This
  acceptance criterion is unmet; current local changes are not on that SHA.
- The candidate's README assets are referenced; `bun run check:extension`
  passed after bundle regeneration.
- Documentation alignment is complete: the README demo markup and role-guide
  wording were corrected; `package.json` now says 0.0.2; CHANGELOG records the
  task board, SQLite persistence for new Team Runs, and no migration of legacy
  v0.0.1 runs. The Unreleased comparison starts at v0.0.2. No tag or release
  was created.
- Final local validation by SD2 passed: `bun test` (317 tests across 21 files),
  `bun run build:extension`, `bun run check:extension`, and
  `git diff --check`. `plugin/index.js` now contains the resolver fix;
  `panel/main.js` was regenerated; `service/main.js` was unchanged. CR1's
  post-build review confirmed the bundle fix and 107/107 targeted tests.
- Product Manager prepared an English Discord draft describing the verified
  task-board/SQLite functionality, work-in-progress status, personal origin,
  request for feedback, and missing candidate CI run. It has not been posted.
- Preserve all existing tracked and untracked user changes. Do not stage,
  discard, reset, or overwrite them without an explicit request.
- Commit, push, and PR creation are now authorized only as needed for this
  candidate PR. Merge, tag, release, visibility change, and Discord posting
  remain unauthorized. The Discord deliverable is a draft for review.
- Do not claim a security, build, test, or platform result without evidence.

## Team work breakdown

1. **Baseline and delta inventory — Git Workflow Master.** Read-only compare
   the worktree and branch with `main`; identify committed and uncommitted
   changes, paths, generated artifacts, and overlap. No Git mutation.
2. **Publication surface — AI-Generated Code Security Auditor.** Classify
   files for repository visibility versus extension-package distribution;
   review asset necessity, metadata, local artifacts, and sensitive data.
3. **Security review — Application Security Engineer.** Review the release
   delta and relevant boundaries; report severity, evidence, and remediation
   needs. Coordinate independent review within Quality Assurance.
4. **Documentation — Technical Writer.** Compare public documentation and
   version claims with confirmed code and release scope. Make only
   non-conflicting, evidence-backed corrections; report any change to
   user-modified files before editing them.
5. **CI evidence — Test Results Analyzer.** Verify configured checks and
   inspect actual GitHub Actions results for the intended SHA. Report
   platform/job/status gaps; do not push or trigger a workflow by publishing.
6. **Discord draft — Product Manager.** After feature claims are validated,
   prepare a colloquial draft describing Orchestra, its work-in-progress and
   personal-use origins, and the request for feedback and suggestions.
7. **Final verification — Senior Developer and Test Results Analyzer.** After
   source changes are settled, run the approved local tests/build/package
   checks, inspect generated bundle changes, and consolidate evidence.

The Team Lead assigns the baseline task first. Follow-on tasks may start only
after their stated prerequisites and file ownership are clear. A finding that
requires broader edits, risky history changes, or an unresolved product
decision is escalated before action.

## Acceptance criteria

- Branch/worktree delta from `main` is inventoried without losing user edits.
- Each candidate file is classified for GitHub repository and extension
  package separately; README assets and design materials are not conflated.
- No unresolved high/critical security issue remains; other findings have an
  explicit disposition and evidence.
- Public documentation matches verified v0.0.2 behavior and support claims.
- Linux and Windows jobs have actual results recorded for the candidate SHA;
  configuration alone is not counted as a pass.
- Local test/build/package results are recorded, and generated bundles are
  reviewed rather than silently overwritten.
- Discord copy is accurate, colloquial, and clearly marked as a draft.
- The final report lists remaining blockers and keeps publication operations
  behind separate explicit approvals.

The current local candidate is not a release go-ahead. The separate PR must
exclude the non-distributable design commit, preserve the original worktree,
and pass its GitHub checks before any merge, tag, or release.
