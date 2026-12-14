import {
  GUEST_WAIT_ARG_STRING_MAX,
  WAITS_CHECK_BATCH_MAX,
  WAIT_STATE_MAX,
} from "@openchamber/sdk"

export const MAX_RESPONSE_BYTES = 1024 * 1024
export const MAX_WAIT_REQUEST_BYTES = WAITS_CHECK_BATCH_MAX *
  (WAIT_STATE_MAX + 3 * GUEST_WAIT_ARG_STRING_MAX + 1024)

const SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/
const TASK_ID = /^TASK-[0-9a-f]{6}$/
const ACTIVATION_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

export class ResponseTooLargeError extends Error {
  constructor() {
    super("Upstream response exceeds the relay limit")
  }
}

export class RequestTooLargeError extends Error {
  constructor() {
    super("Request body exceeds the relay limit")
  }
}

// Only exact, authenticated GET paths are forwarded. Percent-encoded,
// traversal-shaped, query-string, trailing-slash, and nested variants do not
// match. The plugin revalidates every segment before touching the host.
export function allowedPath(
  method: string | undefined,
  url: string | undefined,
): string | undefined {
  if (method === "POST" && (url === "/waits/start" || url === "/waits/check")) {
    return url
  }
  if (method !== "GET" || !url) return undefined
  const activation = url.match(/^\/v1\/activations\/([^/]+)$/)
  if (activation && ACTIVATION_ID.test(activation[1])) {
    return `/v1/activations/${activation[1]}`
  }
  const session = url.match(
    /^\/v1\/sessions\/([^/]+)\/(team|board|audit)$/,
  )
  if (session && SESSION_ID.test(session[1])) {
    return url
  }
  const task = url.match(/^\/v1\/sessions\/([^/]+)\/tasks\/([^/]+)$/)
  if (task && SESSION_ID.test(task[1]) && TASK_ID.test(task[2])) {
    return url
  }
  return undefined
}

// Read at most `max` bytes. The check runs while streaming, so an oversized
// upstream cannot force the relay to buffer beyond the limit.
export async function readBoundedBody(
  response: Response,
  max = MAX_RESPONSE_BYTES,
): Promise<string> {
  const length = response.headers.get("content-length")
  if (length && Number(length) > max) {
    await response.body?.cancel().catch(() => {})
    throw new ResponseTooLargeError()
  }
  if (!response.body) return ""
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > max) {
        await reader.cancel().catch(() => {})
        throw new ResponseTooLargeError()
      }
      chunks.push(value)
    }
  } finally {
    try {
      reader.releaseLock()
    } catch { /* stream already closed */ }
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    merged.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(merged)
}
