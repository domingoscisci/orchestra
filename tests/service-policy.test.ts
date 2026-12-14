import { expect, test } from "bun:test"
import {
  GUEST_WAIT_ARG_STRING_MAX,
  WAITS_CHECK_BATCH_MAX,
  WAIT_STATE_MAX,
} from "@openchamber/sdk"
import {
  allowedPath,
  MAX_WAIT_REQUEST_BYTES,
  readBoundedBody,
  ResponseTooLargeError,
} from "../service/policy"

const activation = "8a4c3f3d-61d2-4b9b-9d27-1c5c64a03c5e"

test("forwards only exact GET routes", () => {
  for (const path of [
    `/v1/activations/${activation}`,
    "/v1/sessions/main/team",
    "/v1/sessions/main/board",
    "/v1/sessions/main/audit",
    "/v1/sessions/ses_abc-123/tasks/TASK-abcdef",
  ]) {
    expect(allowedPath("GET", path)).toBe(path)
  }
})

test("forwards only the two exact wait POST routes", () => {
  expect(allowedPath("POST", "/waits/start")).toBe("/waits/start")
  expect(allowedPath("POST", "/waits/check")).toBe("/waits/check")
  for (const path of [
    "/waits/start/",
    "/waits/check?x=1",
    "/waits/other",
  ]) {
    expect(allowedPath("POST", path)).toBeUndefined()
  }
  expect(allowedPath("GET", "/waits/start")).toBeUndefined()
})

test("wait relay bound covers the maximum SDK batch and payload fields", () => {
  expect(MAX_WAIT_REQUEST_BYTES).toBeGreaterThanOrEqual(
    WAITS_CHECK_BATCH_MAX *
      (WAIT_STATE_MAX + 3 * GUEST_WAIT_ARG_STRING_MAX),
  )
})

test("rejects non-GET, encoded, traversal, and malformed routes", () => {
  for (const path of [
    "/v1/sessions/main/team",
    "/v1/sessions/main/board",
    "/v1/sessions/main/audit",
    "/v1/sessions/main/tasks/TASK-abcdef",
  ]) {
    expect(allowedPath("POST", path)).toBeUndefined()
  }
  for (const path of [
    "/v1/sessions/main/team?x=1",
    "/v1/sessions/main/team/",
    "/v1/sessions//team",
    "/v1/sessions/main/team/extra",
    "/v1/sessions/%2E%2E/team",
    "/v1/sessions/a%2Fb/board",
    "/v1/sessions/main/tasks/TASK-ABCDEF",
    "/v1/sessions/main/tasks/TASK-abcde",
    "/v1/sessions/main/tasks/TASK-abcdeg",
    "/v1/sessions/main/tasks/TASK-abcdef/extra",
    `/v1/activations/${activation}?x=1`,
    "/v1/activations/not-a-uuid",
  ]) {
    expect(allowedPath("GET", path)).toBeUndefined()
  }
  expect(allowedPath("GET", undefined)).toBeUndefined()
})

test("reads a body at the limit and rejects larger ones", async () => {
  expect(await readBoundedBody(new Response("12345678"), 8)).toBe("12345678")
  expect(await readBoundedBody(new Response(""), 8)).toBe("")
  await expect(readBoundedBody(new Response("123456789"), 8))
    .rejects.toBeInstanceOf(ResponseTooLargeError)
})

test("rejects an oversized declared length before reading", async () => {
  const response = new Response("x", {
    headers: { "content-length": "9" },
  })
  await expect(readBoundedBody(response, 8))
    .rejects.toBeInstanceOf(ResponseTooLargeError)
})
