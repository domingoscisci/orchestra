# TeamRun KV-to-SQLite Offline Cutover

## Status

**Retired for the approved no-migration workflow.** ADR-0008 creates new
SQLite TeamRuns only and leaves legacy KV teams untouched. This runbook
records historical synthetic cutover work; it does not authorize running a
cutover or reading, modifying, deleting, migrating, or promoting real
`team:` values. The host-managed old-bundle gate remains undemonstrated
for any future migration proposal.

This procedure is a design and synthetic-test record, not authorization for a
production cutover. No startup migration is permitted. See
[ADR-0008](../adr/0008-new-team-runs-without-kv-migration.md) for the
current activation policy.

## Activation preflight and separate migration gate

When SQLite has no TeamRun for the root session, activation reads only the
corresponding KV key, `team:<rootSessionID>`. A successful `undefined` result
  allows activation. Any present value, including malformed legacy data, blocks
  activation with a message to use the earlier bundle for that team or create
  a new team from a new root session. A KV read
error propagates and fails closed. No KV scan, fallback, dual-write, or
migration is performed by activation.

This lookup is not consent to migrate. A future migration requires a separate
user-consent step and a separately approved offline migration operation. Both
remain disabled until host enforcement against KV-only bundles and global
writer quiescence are demonstrated as specified below.

## Required evidence before cutover

The following gates apply only if a future decision reintroduces migration.
Their NO-GO status does not block creating new SQLite teams under ADR-0008;
that release still needs independent runtime, path, and regression checks.

1. **Host enforcement:** identify the managed policy/version gate and its
   administrator-owned configuration. Demonstrate on a disposable host that
   it rejects the KV-only bundle both on a fresh launch and after restart.
   Verify that an already-running process is stopped; a launch deny alone
   does not quiesce existing writers. Record host/version, policy, logs, and
   test results. If this control cannot be demonstrated, stop: NO-GO.
2. **Quiescence:** inventory every OpenCode process/profile capable of loading
   the plugin, including standalone and background processes. Stop them using
   the supported host controls; independently verify none remain and prevent
   new launches for the migration window. Do not infer quiescence from an
   empty session list or a SQLite lock.
3. **Preflight:** verify the supported runtime, canonical application data
   directory, same-filesystem staging/backup paths, private directory/file
   permissions, free space, and an approved recovery operator. Keep unrelated
   audit and activation-receipt keys out of scope.
4. **Source snapshot:** scan only `team:` using the verified storage API,
   lexicographic ordering, and exclusive `after` cursor. Persist each page
   only into a temporary owner-only backup; reject duplicate keys/cursors,
   malformed pages, and incomplete scans. Hash canonical serialized values
   and the complete source snapshot. Keep KV unchanged.
5. **Staging:** validate every document, key/run ID correspondence, schema,
   UTF-8 size limits, and unknown-field preservation. Import to a new SQLite
   staging database on the same filesystem. Verify source count equals row
   count, per-value hashes, source snapshot hash, schema, and
   `PRAGMA integrity_check = 'ok'`.
6. **Resume rule:** only resume from an immutable, fully verified backup.
   Re-scan the source and require the exact snapshot hash and count to match.
   Rebuild staging from scratch into a new unique path; never append to an
   uncertain partial database. Repeating this process must produce the same
   rows and hashes. Any mismatch or ambiguous artifact is a stop/no-go.
7. **Atomic import/promotion:** `TeamRunStore.importBatch()` now provides an
   all-or-nothing SQLite transaction for a validated batch and writes the
   source hash, status, and imported count in the same transaction. A
   pre-existing run ID or different migration hash rejects the whole batch
   without overwriting rows. Retrying the same hash is idempotent only when
   status, count, and every imported row match. The primitive accepts an
   injected database path; it is not connected to the production path or
   storage scan and is not authorization to cut over. Do not replace the
   canonical database file with `fs.rename()` or another generic path
   operation. Keep old writers stopped and host enforcement active throughout
   any future approved import. Do not dual-write or remove KV values.
8. **Rollback:** preserve the owner-only KV backup and leave KV untouched
   through the rollback window. Roll back only to a SQLite-aware bundle and a
   verified SQLite backup. A KV-only downgrade requires a separately approved
   reverse migration and continued prevention of old writers until complete.

## Synthetic evidence and limits

- `tests/team-run-migration-node.mjs` uses a temporary fixture. It checks
  lexicographic `team:`-only pagination over five synthetic keys, owner-only
  backup mode, per-entry and snapshot hashes, preservation/readback of unknown
  fields, row/count/schema metadata, SQLite integrity, and cleanup after an
  injected staging failure while preserving the fixture KV and backup. The
  fixture pagination is a test double, not an OpenCode Storage API call.
- A prior isolated OpenCode 2.2.6 probe covered five synthetic keys through the
  host Storage API and verified scan ordering/cursor pagination. It did not
  access production storage.
- Re-running the fixture scan and rebuilding into fresh paths confirms the
  same snapshot hash and rows for unchanged input. The fixture resume path
  verifies the retained backup hash, each entry hash, and equality with the
  rescanned source before rebuilding from that backup. A changed fixture
  changes the snapshot hash. A child process is killed with SIGKILL while an
  import transaction is open; reopening confirms SQLite rollback/integrity and
  the fixture is rebuilt from the verified backup into a fresh database with
  matching row count and documents. The importer tests also inject a
  pre-commit error, kill a child during the transaction, kill a child after
  commit but before its response, and retry the committed hash; they verify
  row/marker atomicity, conflict handling, readback, and integrity. These are
  temporary-database tests, not a production cutover or filesystem-fault test.
- **2026-11-28 disposable NAS container smoke:** the configured local image
  `openchamber-local:2.8.0` started in a separate Compose project with network
  access disabled, a random UI password, and six temporary bind mounts owned by
  the image's runtime UID/GID. An in-container loopback request returned HTTP
  200. The test container, Compose network, and temporary directories were
  removed and cleanup was verified. An initial attempt using fresh named
  volumes exited with `EACCES` because their directories were not writable by
  the image user; that attempt was also cleaned up. This verifies only that the
  current container image can start and serve locally on this NAS. It does not
  test a KV-only bundle, host enforcement, global writer quiescence, production
  mounts, plugin behavior, or SQLite migration.
- **2026-11-28 NAS stop/recovery check:** with downtime authorized, the live
  `openchamber` container was stopped gracefully. The host process inventory
  went from three OpenCode-named processes to zero; the container reported
  stopped. It was restarted with the same image ID and `unless-stopped` policy,
  and its local HTTP endpoint returned 200. The visible Docker inventory showed
  no other container mounting the OpenCode share/state/config directories
  (Syncthing mounted the source-code directory only). Docker reported no
  authorization plugins (`null`), and the Compose file contains no old-bundle
  deny rule. This proves only a local stop/recovery path: it does not prevent
  an administrator or UGOS from starting another writer, inventory other hosts,
  or demonstrate host enforcement. No TeamRun data was read.
- **2026-11-29 local historical-plugin check:** commit `863bdee` is a
  KV-only revision. Its archived test suite initially failed intermittently
  (63/64) because the concurrent-activation test released the first
  permission request to arrive but awaited the first invocation; arrival order
  can reverse. With the invocations ordered at the permission barrier, the
  archived suite passed 15 consecutive runs (64/64 each). The same test
  correction is present in the working tree; the current suite passed 68/68,
  and the targeted concurrent test passed 20 consecutive runs. OpenCode 2.2.6
  loaded the unchanged archived plugin as active in a private local server
  with isolated HOME, XDG paths, database, configuration, and workspace.
  A separate temporary wrapper imported that historical source and verified
  a synthetic `team:` key round-trip through the real host Storage API. It
  invoked the unchanged historical `activate_team` executor in that isolated
  host against a deliberately malformed fixture keyed to a temporary session;
  the historical validator rejected it as invalid persisted team state.
  Both private servers and their temporary directories were removed. This
  establishes host-backed KV access on the historical activation path, not
  successful activation of a valid team or administrative denial of old
  bundles on any deployment host.
- **2026-11-29 additional local probes:** an isolated OpenCode 2.2.6 server
  loaded the archived historical source through a temporary test wrapper.
  After one approval scoped to the synthetic session, the historical
  `activate_team` executor created a valid team and persisted its `team:` KV
  document through the real host Storage API. A second activation recognized
  that existing valid team and refused to create another. In a separate
  disposable local server, a macOS `sandbox-exec` profile denied reads of
  the archived plugin directory. OpenCode logged `EPERM` while loading that
  plugin; it did not become active on either a fresh launch or a restart.
  Both processes were stopped and all temporary profiles, data, and servers
  were removed. The sandbox profile was created by this test, not managed by
  an administrator or enforced for other OpenCode processes. It demonstrates
  a local OS denial mechanism, **not** the required host-managed version
  gate, existing-writer quiescence, or a production cutover. NO-GO remains.
- **2026-11-29 local bypass control:** with the same isolated OpenCode 2.2.6
  profile and archived KV-only plugin, a launch under the temporary macOS
  sandbox failed to load the plugin with `EPERM`. After stopping that server,
  a fresh launch without the sandbox loaded the historical plugin as active.
  Both processes were stopped and all disposable files were removed. This
  confirms that the caller-controlled sandbox is optional and cannot serve
  as the required administrator-enforced launch gate. No production data or
  processes were used; NO-GO remains.
- **2026-11-29 isolated local gate feasibility:** on macOS 27.2.1, the
  unprivileged account can run OpenCode directly outside the test sandbox.
  A read-only inventory found two already-running OpenCode-named processes
  and no locally named OpenCode/Orchestra system extension; neither finding
  proves the absence of other host policy. The Mac reports MDM enrollment,
  but its administrator policy was not inspected or modified. No
  administrator-owned rule compelling all OpenCode launches to use the
  sandbox was identified or tested. The prior fresh-launch and restart
  denials are therefore evidence for a **voluntary** launcher only. A
  version-aware host gate would require an identified administrative
  enforcement surface, its operator's approval, and a separate test for
  bypass, restart, and already-running writers. Do not treat this local
  probe as satisfying the host-enforcement gate; NO-GO remains.
- **File replacement promotion remains unimplemented and untested.** No
  atomic-rename protocol or before/after-rename failure injection is claimed.
  The available primitive promotes data only by committing the batch into the
  chosen SQLite database. Production path selection, process quiescence,
  host enforcement, and operator recovery remain unverified; NO-GO remains.
- The current SQLite store requests rollback-journal `DELETE` mode and
  `synchronous=FULL`. A file replacement protocol would still need closed
  connections, verified absence of `-journal`, `-wal`, and `-shm` sidecars,
  a recoverable SQLite-consistent backup, and proof that no process retains an
  old database handle. Never delete sidecars manually.
- POSIX same-filesystem rename provides a namespace operation, not by itself
  power-loss durability or coordinated replacement of SQLite sidecars.
  Windows uses different replace/move APIs and handle-sharing rules; Node's
  generic `fs.rename()` does not establish the required cross-platform
  durability contract. No file-level promotion is supported or verified on
  macOS, Linux, or Windows. The recommended transactional-import design avoids
  pathname replacement; it also remains unimplemented and unverified.
- No synthetic test proves host-managed launch prevention or global process
  quiescence. Linux and Windows gates also remain open.

## Current no-go evidence

The required host-managed policy and a verifiable inventory/stop mechanism for
all plugin-capable processes have not been produced. Evidence needed to clear
the blocker is the host-owned configuration plus repeatable deny/restart tests,
including proof that running KV-only writers are terminated or cannot remain
active, and a complete operator-recorded process quiescence check. Until then,
production KV access and cutover are prohibited.

## Disposable Docker-host rehearsal

This rehearsal tests host enforcement and process control only. It does not
read or migrate real `team:` data and cannot by itself authorize production
cutover.

### Isolation requirements

- Use a disposable copy of the deployment with a separate project and fresh
  application-data volume. Do not mount or copy the production data volume,
  credentials, or user sessions into it.
- Record the exact NAS/OS version, Docker Engine version, container image
  digest, restart policy, and mount list before testing. Redact secrets from
  any shared Compose or inspect output.
- Identify every process that can load the Orchestra plugin. Confirm whether
  OpenCode runs in the same container as OpenChamber or in a separate process
  or container; stopping only one container is not proof of global
  quiescence.
- Use only a known KV-only bundle and synthetic data in the disposable
  environment. Never run a storage scan against production.

### Gate A — host enforcement

1. Identify the administrator-owned mechanism that denies the KV-only bundle.
   A pinned image tag, a stopped container, or Docker's restart policy alone
   is not an enforcement control.
2. With the disposable data volume, attempt a fresh start using the KV-only
   bundle. Record the denial and its source.
3. Restart the container and NAS, then repeat the attempt. The same host
   control must still deny the bundle.
4. Start the disposable KV-only process before applying the deny, then verify
   the control terminates it or prevents it from continuing to write.
5. Mark this gate **FAIL / NO-GO** if an operator can bypass the control by
   selecting another image or starting another plugin-capable process.

### Gate B — writer quiescence

1. Inventory every OpenCode-capable container, process, profile, and other
   host that can access the TeamRun store.
2. Stop those processes with the supported NAS/container controls. Disable
   automatic restart and prevent new launches for the rehearsal window.
3. Independently verify the inventory has no remaining writer, using host
   process/container state rather than only the OpenChamber session list or
   SQLite locks.
4. Repeat the check after a container/NAS restart attempt. Any writer that
   returns, or any unaccounted host, means **FAIL / NO-GO**.

### Evidence to retain

Record the test date, operator, NAS model and OS version, Docker version,
container image digest, sanitized mount/restart configuration, enforcement
mechanism and administrator, launch/restart/termination results, process
inventory method and result, and relevant sanitized logs. Keep this evidence
separate from application data. The gate remains NO-GO until it is reviewed
and shown to cover every writer.

## Promotion protocol decision and required gates

Prefer a single SQLite transaction on the stable canonical path over swapping
the staging database file. Within that transaction, import all validated rows
and write the source hash/migration marker. This makes the SQLite commit the
promotion point; before commit, the old canonical contents remain authoritative,
and after commit, the complete imported set is authoritative. The synthetic
`importBatch()` primitive implements this transaction and refuses a different
source snapshot. It is not connected to real KV reads or the canonical
production path and does not authorize migration.

The importer-only synthetic failure matrix passes:

1. Inject failure before commit and SIGKILL during the transaction: no imported
   rows or migration markers are visible and `integrity_check` is `ok`.
2. SIGKILL after commit before response: all imported rows/markers remain and
   same-hash retry returns idempotently without duplicate rows.
3. Different-hash retry and batches containing pre-existing run IDs fail
   without overwriting or partially inserting.
4. Verify counts, per-document and source hashes, schema, unknown-field
   preservation, backup recovery, and owner-only POSIX backup mode.

The transaction tests have run in the available local Node/SQLite environment;
they do not constitute verification on every supported host runtime/OS. Before
reconsidering cutover, independently verify host writer prevention,
quiescence, canonical path/ACLs, and operator recovery in the supported host.
No cross-platform support or production cutover is implied.

If a future decision instead selects file replacement, require an OS-specific
protocol and proof for each OS/filesystem. At minimum test replacement failure
before and after namespace publication, directory/volume durability, backup
recovery, stale open handles, and absence of SQLite sidecars. macOS/Linux
same-filesystem rename semantics alone are insufficient, and Windows cannot be
declared supported from Node `fs.rename()` behavior alone.

References:

- [SQLite atomic commit](https://www.sqlite.org/atomiccommit.html)
- [SQLite WAL and sidecar files](https://www.sqlite.org/wal.html)
- [SQLite online backup API](https://www.sqlite.org/backup.html)
- [POSIX `rename()`](https://pubs.opengroup.org/onlinepubs/9799919799/functions/rename.html)
- [Windows `ReplaceFileW`](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-replacefilew)
- [Windows `MoveFileExW`](https://learn.microsoft.com/en-us/windows/win32/api/winbase/nf-winbase-movefileexw)
- [Node.js filesystem API](https://nodejs.org/api/fs.html)
