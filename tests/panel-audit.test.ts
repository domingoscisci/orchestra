import { expect, test } from "bun:test"
import { readFile } from "node:fs/promises"
import { parseAuditEvents } from "../panel/audit"

const event = {
  at: 1_800_000_000_000,
  operation: "delete_agent",
  decision: "allowed",
  resources: ["target:child-1 (Builder)"],
  sessionID: "parent-1",
  rootSessionID: "root-1",
}

test("parses bounded audit records", () => {
  expect(parseAuditEvents(JSON.stringify({
    events: [{ ...event, permissionRequestId: "native-permission-1" }],
  }))).toMatchObject([{ permissionRequestId: "native-permission-1" }])
  expect(() => parseAuditEvents(JSON.stringify({
    events: Array.from({ length: 101 }, () => event),
  }))).toThrow("Invalid audit response")
})

test("rejects malformed audit data", () => {
  for (const value of [
    "{",
    JSON.stringify({ events: [{ ...event, decision: "approved" }] }),
    JSON.stringify({ events: [{ ...event, resources: ["x".repeat(4097)] }] }),
  ]) {
    expect(() => parseAuditEvents(value)).toThrow("Invalid audit response")
  }
  expect(() => parseAuditEvents(JSON.stringify({
    events: [{ ...event, permissionRequestId: "x".repeat(257) }],
  }))).toThrow("Invalid audit response")
})

test("panel exposes details and audit, not approval controls", async () => {
  const source = await readFile(new URL("../panel/main.ts", import.meta.url), "utf8")
  expect(source).toContain("data-audit")
  expect(source).toContain('<details class="audit-operation" data-audit-key=')
  expect(source).toContain('openOperations.has(JSON.stringify([event.at, event.operation, event.resources]))')
  expect(source).toContain('class="legacy-team-alert" role="alert"')
  expect(source.indexOf('<section data-audit'))
    .toBeLessThan(source.indexOf('class="footnote"'))
  expect(source).toContain("Team composition")
  expect(source).not.toContain("data-approve")
  expect(source).not.toContain("data-deny")
  expect(source).not.toContain("/approvals")
})
