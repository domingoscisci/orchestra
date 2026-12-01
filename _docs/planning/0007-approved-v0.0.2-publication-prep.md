# 0007-approved-v0.0.2-publication-prep

- Status: Done — PR #2 is open and candidate CI is green; merge/release remain
  separate owner decisions.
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
- [x] Create the clean PR from `origin/main`, exclude design previews from its
      resulting tree while preserving history, and verify candidate CI.

## Objective

Prepare the current Orchestra worktree for a v0.0.2 publication decision.
Reconcile branch changes with `main`, review what belongs in the repository
versus the extension package, check documentation and security, establish
build/test evidence for the existing platform profile, and prepare (but do not
publish) a Discord announcement.

## Approved scope and constraints

- PR #1 is already merged into `main`; compare the current branch and worktree
  with `main`, not with the PR.
- GitHub confirms PR #1 merged at
  `aaf08bf09ffba398bebfa77bb2f352602801039f`. The local `origin/main` ref
  matches that merge commit; `f6b0e86` is the additional mockup commit on the
  original branch.
- The owner authorized creating the v0.0.2 PR, including the necessary commit
  and push. The PR was prepared from `origin/main` in a separate worktree;
  the original branch and worktree were preserved, and the branch-only mockup
  commit is not in the PR history.
- The owner chose to remove the two inherited design previews
  (`_docs/design/team-setup-panel.html` and `.png`) from the PR's resulting
  tree while preserving their existing Git history. No history was rewritten.
- The baseline report found 9 modified tracked files and 12 untracked paths.
  Changes overlap README, panel, plugin, source, and tests; preserve them.
  `panel/main.js` was verified against `panel/main.ts` and regenerated.
- The publication inventory found five README-referenced files under
  `assets/readme/`; retain them in the GitHub repository. Unreferenced
  `_docs/design/` mockups, screenshots, and video are not distribution
  artifacts. `.DS_Store`, `/spike/`, and local/team state are excluded.
- Security review by ASE and independent CR1 review found no demonstrated
  exploitable vulnerability. They identified a low-severity ambiguous alias
  resolution; the resolver now rejects collisions and the fix is in the plugin
  bundle. Later CI found critical GHSA-ghv9-86vm-4v8m in transitive
  `cross-spawn` 7.0.6. The PR pins patched 7.1.0 in `package.json` and
  `bun.lock`; the dependency audit now passes.
- Use the existing standard platform profile: Linux (`ubuntu-24.04`) and
  Windows (`windows-2022`), not macOS. Linux runs tests, extension build,
  bundle parity, and package check. Windows runs tests, SQLite availability,
  and package check; it does not build and compare bundles.
- Candidate PR #2 targets `main`, based on
  `aaf08bf09ffba398bebfa77bb2f352602801039f`. Its current head is
  `9376b33e09e492549ca30be044379d8973bd825a`.
- CI run 46684618979 on the current head passed all three jobs after rerunning
  the failed Linux job: `verify`, `security`, and `windows`. The first
  Linux attempt had one non-reproduced SQLite initialization failure; the
  rerun passed. The previous head's initial CI also passed all three jobs.
- Final local validation passed: `bun test` (317 tests across 21 files),
  `bun run build:extension`, `bun run check:extension`, `bun audit` after
  the patched dependency override, and `git diff --check`.
- The README install URL now follows the repository's default branch instead
  of pinning `#v0.0.2`. OpenChamber offers, but does not silently install,
  updates after a higher package version is detected. Existing installs pinned
  to a release tag remain pinned to that tag.
- Product Manager prepared an English Discord draft describing verified
  task-board/SQLite functionality, work-in-progress status, personal origin,
  request for feedback, and the candidate-CI caveat. It has not been posted.
- Preserve all existing tracked and untracked user changes. Do not stage,
  discard, reset, or overwrite them without an explicit request.
- Commit, push, and PR creation/updates were authorized for this candidate PR.
  Merge, tag, release, visibility change, and Discord posting remain separate
  actions requiring explicit approval.
- Do not claim a security, build, test, or platform result without evidence.

## Team work breakdown

1. **Baseline and delta inventory — Git Workflow Master.** Read-only compare
   the worktree and branch with `main`; identify committed and uncommitted
   changes, paths, generated artifacts, and overlap.
2. **Publication surface — AI-Generated Code Security Auditor.** Classify files
   for repository visibility versus extension-package distribution; review
   asset necessity, metadata, local artifacts, and sensitive data.
3. **Security review — Application Security Engineer.** Review the release
   delta and relevant boundaries; report severity, evidence, and remediation.
4. **Documentation — Technical Writer.** Compare public documentation and
   version claims with confirmed code and release scope.
5. **CI evidence — Test Results Analyzer.** Verify configured checks and actual
   GitHub Actions results for the intended SHA.
6. **Discord draft — Product Manager.** Prepare an accurate, colloquial draft
   after feature claims are validated.
7. **Final verification — Senior Developer and Test Results Analyzer.** Run the
   approved local tests/build/package checks and inspect generated bundles.
8. **PR and CI — Git Workflow Master, independently reviewed by CR2.** Prepare
   an isolated branch from current `origin/main`, remove the inherited previews
   from the result while preserving history, review the candidate, then
   commit/push/open the PR and verify CI. Do not merge or release.

## Acceptance criteria and outcome

- Branch/worktree delta, publication surface, security, docs, and local checks
  were reviewed with evidence; source and generated artifacts are aligned.
- PR #2 is based on current `origin/main`, excludes the branch-only mockup
  commit, and has no design previews in its resulting tree. Existing history is
  preserved.
- Linux and Windows CI passed on the candidate SHA; the exact head is recorded
  above. Security audit passed after the patched transitive dependency override.
- The Discord draft is accurate and remains unposted.
- This plan covers PR preparation and candidate validation only. PR review and
  merge, tag/release, repository visibility, and Discord publication remain
  separate owner decisions.