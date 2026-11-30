import { validateTeamDocument, type TeamDocument } from "../src/core"
import type { TeamRunStore } from "../src/sqlite-persistence"

export function createTeamRunTestStore(
  values: Map<string, unknown>,
  shouldFail?: (operation: "mutate" | "remove") => string | undefined,
): TeamRunStore {
  const revisions = new Map<string, number>()
  return {
    get(runId) {
      const document = values.get(`team:${runId}`)
      if (document === undefined) return undefined
      validateTeamDocument(document)
      return {
        runId,
        revision: revisions.get(runId) ?? 1,
        document: structuredClone(document) as TeamDocument,
      }
    },
    mutate(runId, operation, expectedRevision) {
      const failure = shouldFail?.("mutate")
      if (failure) throw new Error(failure)
      const current = this.get(runId)
      const revision = current?.revision ?? 0
      if (expectedRevision !== undefined && expectedRevision !== revision) {
        throw new Error("revision conflict")
      }
      const document = operation(current?.document)
      validateTeamDocument(document)
      const nextRevision = revision + 1
      values.set(`team:${runId}`, structuredClone(document))
      revisions.set(runId, nextRevision)
      return { runId, revision: nextRevision, document }
    },
    remove(runId, expectedRevision) {
      const failure = shouldFail?.("remove")
      if (failure) throw new Error(failure)
      const current = this.get(runId)
      if (!current) return false
      if (expectedRevision !== undefined && current.revision !== expectedRevision) {
        throw new Error("revision conflict")
      }
      values.delete(`team:${runId}`)
      revisions.delete(runId)
      return true
    },
    importBatch() {
      throw new Error("Migration is not supported by this test store")
    },
    close() {},
  }
}
