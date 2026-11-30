export type LiveStatus = "busy" | "idle" | "unknown"
export type AssignmentStatus = "pending_ack" | "started" | "blocked" | "completed"

export type MemberAssignmentView = {
  acronym: string
  name: string
  role: string
  liveStatus: LiveStatus
  assignment: null | {
    task: string
    status: AssignmentStatus
    taskId?: string
    summary?: string
    updatedAt?: string
  }
}

const MAX_MEMBERS = 100
const MAX_TEXT = 4096
const LIVE_STATUSES = ["busy", "idle", "unknown"]
const ASSIGNMENT_STATUSES = ["pending_ack", "started", "blocked", "completed"]

function invalid(): never {
  throw new Error("Invalid assignment snapshot from the Orchestra service.")
}

function cleanText(value: string) {
  return value
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
}

function requiredText(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > MAX_TEXT) {
    invalid()
  }
  return value.trim()
}

export function clipText(value: string, limit: number) {
  return value.length > limit ? `${value.slice(0, limit)}…` : value
}

// Model-authored task and summary text stays data: strip control characters
// and keep every field bounded before the panel renders it.
export function parseAssignmentSnapshot(value: unknown): MemberAssignmentView[] {
  if (!Array.isArray(value) || value.length > MAX_MEMBERS) invalid()
  return value.map((entry) => {
    if (!entry || typeof entry !== "object") invalid()
    const member = entry as Record<string, unknown>
    const liveStatus = member.liveStatus
    if (typeof liveStatus !== "string" || !LIVE_STATUSES.includes(liveStatus)) {
      invalid()
    }
    let assignment: MemberAssignmentView["assignment"] = null
    if (member.assignment !== null && member.assignment !== undefined) {
      if (typeof member.assignment !== "object") invalid()
      const raw = member.assignment as Record<string, unknown>
      const status = raw.status
      if (typeof status !== "string" || !ASSIGNMENT_STATUSES.includes(status)) {
        invalid()
      }
      assignment = {
        task: cleanText(requiredText(raw.task)),
        status: status as AssignmentStatus,
        ...(raw.taskId !== undefined
          ? {
            taskId: /^TASK-[0-9a-f]{6}$/.test(requiredText(raw.taskId))
              ? raw.taskId as string
              : invalid(),
          }
          : {}),
        ...(raw.summary !== undefined
          ? { summary: cleanText(requiredText(raw.summary)) }
          : {}),
        ...(raw.updatedAt !== undefined
          ? {
            updatedAt: Number.isFinite(Date.parse(requiredText(raw.updatedAt)))
              ? raw.updatedAt as string
              : invalid(),
          }
          : {}),
      }
    }
    return {
      acronym: cleanText(requiredText(member.acronym)),
      name: cleanText(requiredText(member.name)),
      role: cleanText(requiredText(member.role)),
      liveStatus: liveStatus as LiveStatus,
      assignment,
    }
  })
}
