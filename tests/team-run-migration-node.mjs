import assert from "node:assert/strict"
import { readFile, mkdtemp, realpath, rm, stat, access } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { createHash } from "node:crypto"
import { spawn } from "node:child_process"
import { once } from "node:events"
import { fileURLToPath } from "node:url"
import { writeSync } from "node:fs"
import { DatabaseSync } from "node:sqlite"
import { openTeamRunStore } from "../src/sqlite-persistence.ts"
import { migrateSyntheticTeamEntries } from "../src/team-run-migration.ts"

if (process.argv[2] === "--crash-import") {
  const [stagingPath, backupPath] = process.argv.slice(3)
  const backup = JSON.parse(await readFile(backupPath, "utf8"))
  const first = backup.entries[0]
  const runId = first.key.slice("team:".length)
  const store = await openTeamRunStore(stagingPath)
  store.mutate(runId, () => first.value, 0)
  store.close()
  const database = new DatabaseSync(stagingPath)
  database.exec("BEGIN IMMEDIATE")
  database.prepare(
    "UPDATE team_run SET revision = revision + 1 WHERE run_id = ?",
  ).run(runId)
  process.stdout.write("IMPORT_IN_PROGRESS\n")
  await new Promise(() => {})
}
if (process.argv[2] === "--crash-batch-import") {
  const [stagingPath, backupPath, sourceHash] = process.argv.slice(3)
  const backup = JSON.parse(await readFile(backupPath, "utf8"))
  const store = await openTeamRunStore(stagingPath, {
    testHooks: {
      beforeImportCommit() {
        writeSync(1, "BATCH_IMPORT_BEFORE_COMMIT\n")
        while (true) {}
      },
    },
  })
  store.importBatch(
    backup.entries.map(({ key, value }) => ({
      runId: key.slice("team:".length),
      document: value,
    })),
    sourceHash,
  )
}
if (process.argv[2] === "--crash-after-batch-commit") {
  const [stagingPath, backupPath, sourceHash] = process.argv.slice(3)
  const backup = JSON.parse(await readFile(backupPath, "utf8"))
  const store = await openTeamRunStore(stagingPath)
  store.importBatch(
    backup.entries.map(({ key, value }) => ({
      runId: key.slice("team:".length),
      document: value,
    })),
    sourceHash,
  )
  writeSync(1, "BATCH_IMPORT_COMMITTED_NO_RESPONSE\n")
  while (true) {}
}

const root = await realpath(await mkdtemp(join(homedir(), "orchestra-migrate-")))
const stagePath = join(root, "staging.sqlite")
const backupPath = join(root, "team-runs.backup.json")
function syntheticEntry(rootSessionID, teamRunID) {
  return {
    key: `team:${rootSessionID}`,
    value: {
    teamRun: {
      id: teamRunID,
      leadMemberId: "lead",
      createdAt: "2026-11-28T00:00:00.000Z",
      originalAgent: "build",
      unknownField: { preserved: true },
    },
    teamMembers: [{
      id: "lead",
      runId: teamRunID,
      name: "Team Lead",
      acronym: "TL",
      role: "lead",
      session: {
        id: rootSessionID,
        status: "started",
        updatedAt: "2026-11-28T00:00:00.000Z",
      },
    }],
    domains: [],
    board: { schemaVersion: 1, revision: 1, tasks: [], dependencies: [], executions: [], events: [] },
    extraUnknown: ["preserve"],
    },
  }
}
const sourceEntries = Array.from({ length: 5 }, (_, index) =>
  syntheticEntry(`root-session-${index}`, `team-uuid-${index}`),
)
const original = structuredClone(sourceEntries[0])
const kvValues = new Map([
  ["audit:synthetic", { ignored: true }],
  ...sourceEntries.map((entry) => [entry.key, entry.value]),
])
async function scanAllTeamEntries(limit = 2) {
  const scanned = []
  let after
  while (true) {
    const page = [...kvValues.entries()]
      .filter(([key]) => key.startsWith("team:") && (!after || key > after))
      .sort(([left], [right]) => left.localeCompare(right))
      .slice(0, limit)
      .map(([key, value]) => ({ key, value: structuredClone(value) }))
    const remaining = [...kvValues.keys()].filter((key) =>
      key.startsWith("team:") && (!after || key > after),
    ).length
    const next = remaining > page.length ? page.at(-1)?.key : undefined
    scanned.push(...page)
    if (!next) break
    assert.equal(page.at(-1).key, next)
    assert.ok(!after || next > after)
    after = next
  }
  return scanned
}

try {
  const scannedEntries = await scanAllTeamEntries()
  assert.deepEqual(scannedEntries.map(({ key }) => key), sourceEntries.map(({ key }) => key))
  assert.equal(scannedEntries.length, 5)
  const snapshotHash = createHash("sha256")
    .update(JSON.stringify(scannedEntries))
    .digest("hex")
  const sourceBefore = JSON.stringify([...kvValues])

  const collisionPath = join(root, "same-output")
  await assert.rejects(
    migrateSyntheticTeamEntries(scannedEntries, collisionPath, collisionPath),
    /paths must differ/,
  )
  await assert.rejects(access(collisionPath), { code: "ENOENT" })

  const migration = await migrateSyntheticTeamEntries(scannedEntries, stagePath, backupPath)
  assert.equal(JSON.stringify([...kvValues]), sourceBefore)
  if (process.platform !== "win32") {
    assert.equal((await stat(backupPath)).mode & 0o777, 0o600)
  }
  const backup = JSON.parse(await readFile(backupPath, "utf8"))
  assert.equal(backup.entries.length, 5)
  assert.deepEqual(backup.entries[0].value, sourceEntries[0].value)
  assert.equal(
    backup.entries[0].sha256,
    createHash("sha256").update(JSON.stringify(original.value)).digest("hex"),
  )
  assert.equal(
    createHash("sha256").update(await readFile(backupPath, "utf8")).digest("hex"),
    migration.sourceHash,
  )
  const store = await openTeamRunStore(stagePath)
  assert.equal(
    new DatabaseSync(stagePath)
      .prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    5,
  )
  for (const entry of sourceEntries) {
    assert.deepEqual(store.get(entry.key.slice("team:".length)).document, entry.value)
  }
  store.close()
  const database = new DatabaseSync(stagePath)
  assert.equal(database.prepare("PRAGMA integrity_check").get().integrity_check, "ok")
  assert.equal(
    database.prepare("SELECT value FROM metadata WHERE key = 'migration'").get().value,
    migration.sourceHash,
  )
  assert.equal(
    database.prepare("SELECT value FROM metadata WHERE key = 'schema_version'").get().value,
    "1",
  )
  assert.deepEqual(
    database.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' ORDER BY name")
      .all().map(({ name }) => name),
    ["metadata", "team_run"],
  )
  database.close()

  const importEntries = sourceEntries.map(({ key, value }) => ({
    runId: key.slice("team:".length),
    document: value,
  }))
  const invalidBatchPath = join(root, "invalid-batch-import.sqlite")
  const invalidBatchStore = await openTeamRunStore(invalidBatchPath)
  const invalidBatch = structuredClone(importEntries)
  invalidBatch[1].document.teamRun.id = ""
  assert.throws(
    () => invalidBatchStore.importBatch(invalidBatch, migration.sourceHash),
    /teamRun.id is missing/,
  )
  invalidBatchStore.close()
  const invalidBatchDatabase = new DatabaseSync(invalidBatchPath)
  assert.equal(
    invalidBatchDatabase.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    0,
  )
  assert.equal(
    invalidBatchDatabase.prepare("SELECT COUNT(*) AS count FROM metadata WHERE key LIKE 'migration%'").get().count,
    0,
  )
  assert.equal(
    invalidBatchDatabase.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  )
  invalidBatchDatabase.close()

  const failedImportPath = join(root, "failed-import.sqlite")
  const failedImport = await openTeamRunStore(failedImportPath, {
    testHooks: { beforeImportCommit() { throw new Error("before commit") } },
  })
  assert.throws(
    () => failedImport.importBatch(importEntries, migration.sourceHash),
    /before commit/,
  )
  failedImport.close()
  const failedDatabase = new DatabaseSync(failedImportPath)
  assert.equal(
    failedDatabase.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    0,
  )
  assert.equal(
    failedDatabase.prepare("SELECT COUNT(*) AS count FROM metadata WHERE key LIKE 'migration%'").get().count,
    0,
  )
  assert.equal(failedDatabase.prepare("PRAGMA integrity_check").get().integrity_check, "ok")
  failedDatabase.close()

  const retryPath = join(root, "retry-import.sqlite")
  const retryStore = await openTeamRunStore(retryPath)
  const committed = retryStore.importBatch(importEntries, migration.sourceHash)
  assert.deepEqual(committed, {
    sourceHash: migration.sourceHash,
    imported: sourceEntries.length,
    idempotent: false,
  })
  // Model the response being lost after SQLite committed.
  assert.throws(() => {
    retryStore.importBatch(importEntries, migration.sourceHash)
    throw new Error("commit-before-response")
  }, /commit-before-response/)
  assert.equal(
    retryStore.importBatch(importEntries, migration.sourceHash).idempotent,
    true,
  )
  assert.throws(
    () => retryStore.importBatch(importEntries, "f".repeat(64)),
    /Migration marker conflicts/,
  )
  retryStore.close()
  const retryDatabase = new DatabaseSync(retryPath)
  assert.equal(
    retryDatabase.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    sourceEntries.length,
  )
  assert.equal(
    retryDatabase.prepare("SELECT value FROM metadata WHERE key = 'migration_status'").get().value,
    "complete",
  )
  assert.equal(
    retryDatabase.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  )
  retryDatabase.close()

  const committedCrashPath = join(root, "committed-crash.sqlite")
  const committedChild = spawn(process.execPath, [
    "--experimental-strip-types",
    fileURLToPath(import.meta.url),
    "--crash-after-batch-commit",
    committedCrashPath,
    backupPath,
    migration.sourceHash,
  ], { stdio: ["ignore", "pipe", "inherit"] })
  let committedOutput = ""
  const committedWithoutResponse = new Promise((resolve, reject) => {
    committedChild.stdout.on("data", (chunk) => {
      committedOutput += chunk
      if (committedOutput.includes("BATCH_IMPORT_COMMITTED_NO_RESPONSE")) resolve()
    })
    committedChild.once("error", reject)
    committedChild.once("exit", (code) => reject(
      new Error(`Committed importer exited before lost-response point: ${code}`),
    ))
  })
  await committedWithoutResponse
  committedChild.kill("SIGKILL")
  const [, committedSignal] = await once(committedChild, "exit")
  assert.equal(committedSignal, "SIGKILL")
  const recoveredCommit = await openTeamRunStore(committedCrashPath)
  assert.equal(
    recoveredCommit.importBatch(importEntries, migration.sourceHash).idempotent,
    true,
  )
  recoveredCommit.close()
  const recoveredCommitDb = new DatabaseSync(committedCrashPath)
  assert.equal(
    recoveredCommitDb.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    sourceEntries.length,
  )
  assert.equal(
    recoveredCommitDb.prepare("SELECT value FROM metadata WHERE key = 'migration'").get().value,
    migration.sourceHash,
  )
  assert.equal(
    recoveredCommitDb.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  )
  recoveredCommitDb.close()

  const conflictPath = join(root, "conflict-import.sqlite")
  const conflictStore = await openTeamRunStore(conflictPath)
  conflictStore.mutate(
    importEntries.at(-1).runId,
    () => importEntries.at(-1).document,
    0,
  )
  const existingBefore = conflictStore.get(importEntries.at(-1).runId)
  assert.throws(
    () => conflictStore.importBatch(importEntries, migration.sourceHash),
    /TeamRun already exists/,
  )
  assert.deepEqual(conflictStore.get(importEntries.at(-1).runId), existingBefore)
  conflictStore.close()
  const conflictDatabase = new DatabaseSync(conflictPath)
  assert.equal(
    conflictDatabase.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    1,
  )
  assert.equal(
    conflictDatabase.prepare("SELECT COUNT(*) AS count FROM metadata WHERE key LIKE 'migration%'").get().count,
    0,
  )
  assert.equal(conflictDatabase.prepare("PRAGMA integrity_check").get().integrity_check, "ok")
  conflictDatabase.close()

  const crashImportPath = join(root, "crash-import.sqlite")
  const crashImport = spawn(process.execPath, [
    "--experimental-strip-types",
    fileURLToPath(import.meta.url),
    "--crash-batch-import",
    crashImportPath,
    backupPath,
    migration.sourceHash,
  ], { stdio: ["ignore", "pipe", "inherit"] })
  let crashOutput = ""
  const beforeCommit = new Promise((resolve, reject) => {
    crashImport.stdout.on("data", (chunk) => {
      crashOutput += chunk
      if (crashOutput.includes("BATCH_IMPORT_BEFORE_COMMIT")) resolve()
    })
    crashImport.once("error", reject)
    crashImport.once("exit", (code) => reject(
      new Error(`Batch importer exited before commit point: ${code}`),
    ))
  })
  await beforeCommit
  crashImport.kill("SIGKILL")
  const [, crashSignal] = await once(crashImport, "exit")
  assert.equal(crashSignal, "SIGKILL")
  const afterCrash = await openTeamRunStore(crashImportPath)
  assert.equal(afterCrash.get(importEntries[0].runId), undefined)
  afterCrash.close()
  const afterCrashDb = new DatabaseSync(crashImportPath)
  assert.equal(
    afterCrashDb.prepare("SELECT COUNT(*) AS count FROM team_run").get().count,
    0,
  )
  assert.equal(
    afterCrashDb.prepare("SELECT COUNT(*) AS count FROM metadata WHERE key LIKE 'migration%'").get().count,
    0,
  )
  assert.equal(afterCrashDb.prepare("PRAGMA integrity_check").get().integrity_check, "ok")
  afterCrashDb.close()
  const postCrashRetry = await openTeamRunStore(crashImportPath)
  postCrashRetry.importBatch(importEntries, migration.sourceHash)
  postCrashRetry.close()

  const rollbackDatabase = join(root, "rollback.sqlite")
  const rollbackBackup = join(root, "rollback.backup.json")
  await assert.rejects(
    migrateSyntheticTeamEntries(
      scannedEntries,
      rollbackDatabase,
      rollbackBackup,
      async (path) => {
        const opened = await openTeamRunStore(path)
        return {
          ...opened,
          importBatch() { throw new Error("injected staging failure") },
        }
      },
    ),
    /injected staging failure/,
  )
  await assert.rejects(access(rollbackDatabase), { code: "ENOENT" })
  assert.equal(JSON.parse(await readFile(rollbackBackup, "utf8")).entries.length, 5)

  const interruptedStage = join(root, "interrupted.sqlite")
  const child = spawn(process.execPath, [
    "--experimental-strip-types",
    fileURLToPath(import.meta.url),
    "--crash-import",
    interruptedStage,
    backupPath,
  ], { stdio: ["ignore", "pipe", "inherit"] })
  let childOutput = ""
  const reachedImport = new Promise((resolve, reject) => {
    child.stdout.on("data", (chunk) => {
      childOutput += chunk
      if (childOutput.includes("IMPORT_IN_PROGRESS")) resolve()
    })
    child.once("error", reject)
    child.once("exit", (code) => reject(
      new Error(`Import child exited before crash point: ${code}`),
    ))
  })
  await reachedImport
  child.kill("SIGKILL")
  const [, signal] = await once(child, "exit")
  assert.equal(signal, "SIGKILL")
  const interrupted = await openTeamRunStore(interruptedStage)
  assert.equal(interrupted.get("root-session-0").revision, 1)
  assert.deepEqual(
    interrupted.get("root-session-0").document,
    sourceEntries[0].value,
  )
  interrupted.close()
  const interruptedDb = new DatabaseSync(interruptedStage)
  assert.equal(interruptedDb.prepare(
    "SELECT COUNT(*) AS count FROM team_run",
  ).get().count, 1)
  assert.equal(
    interruptedDb.prepare("PRAGMA integrity_check").get().integrity_check,
    "ok",
  )
  interruptedDb.close()

  const resumedDatabase = join(root, "resumed.sqlite")
  const resumedBackup = join(root, "resumed.backup.json")
  const rescannedEntries = await scanAllTeamEntries()
  const backupText = await readFile(backupPath, "utf8")
  const verifiedBackup = JSON.parse(backupText)
  assert.equal(
    createHash("sha256").update(backupText).digest("hex"),
    migration.sourceHash,
  )
  assert.deepEqual(
    rescannedEntries.map(({ key, value }) => ({ key, value })),
    verifiedBackup.entries.map(({ key, value }) => ({ key, value })),
  )
  for (const { value, sha256 } of verifiedBackup.entries) {
    assert.equal(
      createHash("sha256").update(JSON.stringify(value)).digest("hex"),
      sha256,
    )
  }
  assert.equal(
    createHash("sha256").update(JSON.stringify(rescannedEntries)).digest("hex"),
    snapshotHash,
  )
  const changedSnapshot = structuredClone(rescannedEntries)
  changedSnapshot[0].value.extraUnknown.push("changed")
  assert.notEqual(
    createHash("sha256").update(JSON.stringify(changedSnapshot)).digest("hex"),
    snapshotHash,
  )
  const resumed = await migrateSyntheticTeamEntries(
    verifiedBackup.entries.map(({ key, value }) => ({ key, value })),
    resumedDatabase,
    resumedBackup,
  )
  assert.equal(resumed.sourceHash, migration.sourceHash)
  assert.deepEqual(
    JSON.parse(await readFile(resumedBackup, "utf8")).entries.map(({ key, value }) => ({ key, value })),
    sourceEntries,
  )
  const resumedStore = await openTeamRunStore(resumedDatabase)
  const resumedDb = new DatabaseSync(resumedDatabase)
  assert.equal(resumedDb.prepare(
    "SELECT COUNT(*) AS count FROM team_run",
  ).get().count, 5)
  resumedDb.close()
  for (const entry of sourceEntries) {
    assert.deepEqual(
      resumedStore.get(entry.key.slice("team:".length)).document,
      entry.value,
    )
  }
  resumedStore.close()
} finally {
  await rm(root, { recursive: true, force: true })
}
