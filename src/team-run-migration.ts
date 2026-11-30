import { createHash, randomUUID } from "node:crypto"
import { link, lstat, open, realpath, rm, stat, unlink } from "node:fs/promises"
import { basename, dirname, join, resolve } from "node:path"
import { validateTeamDocument, type TeamDocument } from "./core.ts"
import {
  ensurePrivateDatabaseFile,
  ensurePrivateDirectory,
} from "./data-directory.ts"
import { BOARD_MAX_BYTES } from "./core.ts"
import { openTeamRunStore } from "./sqlite-persistence.ts"

export type TeamKVEntry = { key: string; value: unknown }

function hash(value: string) {
  return createHash("sha256").update(value).digest("hex")
}

function sameOutputPath(left: string, right: string) {
  // Conservative case folding avoids collisions on default case-insensitive volumes.
  return resolve(left).normalize("NFC").toLowerCase() ===
    resolve(right).normalize("NFC").toLowerCase()
}

function validateEntries(entries: TeamKVEntry[]) {
  const seen = new Set<string>()
  return entries.map(({ key, value }) => {
    const match = /^team:(.+)$/.exec(key)
    if (!match || seen.has(match[1])) {
      throw new Error(`Invalid or duplicate TeamRun key: ${key}`)
    }
    const runId = match[1]
    seen.add(runId)
    validateTeamDocument(value)
    const document = value as TeamDocument
    const lead = document.teamMembers.find((member) =>
      member.id === document.teamRun.leadMemberId,
    )
    if (lead?.session.id !== runId) {
      throw new Error(`TeamDocument lead does not match storage key: ${key}`)
    }
    const serialized = JSON.stringify(document)
    if (new TextEncoder().encode(serialized).length > 768 * 1024) {
      throw new Error(`TeamDocument exceeds the migration size cap: ${key}`)
    }
    if (document.board !== undefined &&
      new TextEncoder().encode(JSON.stringify(document.board)).length > BOARD_MAX_BYTES) {
      throw new Error(`Board exceeds the migration size cap: ${key}`)
    }
    return {
      key,
      runId,
      document,
      source: JSON.stringify(value),
      sha256: hash(JSON.stringify(value)),
    }
  })
}

export async function migrateSyntheticTeamEntries(
  entries: TeamKVEntry[],
  stagingDatabasePath: string,
  backupPath: string,
  openStore: typeof openTeamRunStore = openTeamRunStore,
) {
  if (sameOutputPath(stagingDatabasePath, backupPath)) {
    throw new Error("Staging database and backup paths must differ")
  }
  const validated = validateEntries(entries)
  const stageParent = await ensurePrivateDirectory(dirname(resolve(stagingDatabasePath)))
  const backupParent = await ensurePrivateDirectory(dirname(resolve(backupPath)))
  if (await realpath(stageParent) !== await realpath(backupParent)) {
    throw new Error("Staging database and backup must share a directory")
  }
  const stagePath = join(stageParent, basename(stagingDatabasePath))
  const backupTarget = join(backupParent, basename(backupPath))
  for (const path of [stagePath, backupTarget]) {
    try {
      await lstat(path)
      throw new Error(`Migration output already exists: ${path}`)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }

  const backup = JSON.stringify({
    version: 1,
    entries: validated.map(({ key, source, sha256 }) => ({
      key, value: JSON.parse(source), sha256,
    })),
  })
  const sourceHash = hash(backup)
  const temporaryBackup = `${backupTarget}.${randomUUID()}.tmp`
  await ensurePrivateDatabaseFile(temporaryBackup)
  let linked = false
  try {
    const backupFile = await open(temporaryBackup, "r+")
    try {
      await backupFile.writeFile(backup, "utf8")
      await backupFile.sync()
      await link(temporaryBackup, backupTarget)
      linked = true
    } finally {
      await backupFile.close()
    }
  } catch (error) {
    if (linked) await unlink(backupTarget).catch(() => undefined)
    throw error
  } finally {
    await unlink(temporaryBackup).catch(() => undefined)
  }
  const backupInfo = await stat(backupTarget)
  if (process.platform !== "win32" && (backupInfo.mode & 0o777) !== 0o600) {
    throw new Error("Migration backup is not owner-only")
  }

  let store: Awaited<ReturnType<typeof openTeamRunStore>> | undefined
  try {
    store = await openStore(stagePath)
    store.importBatch(
      validated.map(({ runId, document }) => ({ runId, document })),
      sourceHash,
    )
    for (const entry of validated) {
      const imported = store.get(entry.runId)
      if (!imported || JSON.stringify(imported.document) !== entry.source) {
        throw new Error(`Staging verification failed: ${entry.runId}`)
      }
    }
    store.close()
    store = undefined
    return { imported: validated.length, sourceHash, backupPath: backupTarget, stagingDatabasePath: stagePath }
  } catch (error) {
    store?.close()
    await Promise.all([
      rm(stagePath, { force: true }),
      rm(`${stagePath}-journal`, { force: true }),
      rm(`${stagePath}-wal`, { force: true }),
      rm(`${stagePath}-shm`, { force: true }),
    ])
    throw error
  }
}
