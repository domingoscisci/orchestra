import { afterEach, describe, expect, test } from "bun:test"
import { execFile as execFileCallback } from "node:child_process"
import {
  chmod, lstat, mkdtemp, realpath, rm, symlink, writeFile,
} from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import { promisify } from "node:util"
import {
  ensurePrivateDatabaseFile,
  ensurePrivateDirectory,
  resolveOrchestraDataDirectory,
} from "../src/data-directory"

const roots: string[] = []
const execFile = promisify(execFileCallback)
// PowerShell-backed ACL checks exceed Bun's 5-second default on hosted Windows.
const windowsTestTimeout = 60_000

async function expectWindowsAcl(path: string, directory: boolean) {
  const script = [
    "$p = $env:ACL_PATH",
    "$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
    `$info = New-Object ${directory ? "System.IO.DirectoryInfo" : "System.IO.FileInfo"}($p)`,
    "$acl = $info.GetAccessControl()",
    "$rules = @($acl.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))",
    "if (-not $acl.AreAccessRulesProtected -or $acl.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $sid -or $rules.Count -ne 1) { exit 1 }",
    "if ($rules[0].IdentityReference.Value -ne $sid -or $rules[0].AccessControlType -ne 'Allow' -or (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl)) { exit 2 }",
    directory
      ? "if (($rules[0].InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ContainerInherit) -eq 0 -or ($rules[0].InheritanceFlags -band [System.Security.AccessControl.InheritanceFlags]::ObjectInherit) -eq 0) { exit 3 }"
      : "if ($rules[0].InheritanceFlags -ne 'None') { exit 4 }",
  ].join("; ")
  await execFile("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command", script,
  ], {
    env: { ...process.env, ACL_PATH: path },
    timeout: 10_000,
  })
}
async function temporaryRoot() {
  const root = await realpath(await mkdtemp(join(homedir(), "orchestra-path-test-")))
  roots.push(root)
  return root
}

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) =>
    rm(root, { recursive: true, force: true }),
  ))
})

describe("secure shared Orchestra data path", () => {
  test("resolves production and development paths identically from an absolute override", async () => {
    const root = await temporaryRoot()
    expect(resolveOrchestraDataDirectory(
      "Orchestra",
      { ORCHESTRA_DATA_DIRECTORY: root } as NodeJS.ProcessEnv,
      process.platform,
      root,
    )).toBe(root)
    expect(resolveOrchestraDataDirectory(
      "Orchestra Dev",
      { ORCHESTRA_DATA_DIRECTORY: root } as NodeJS.ProcessEnv,
      process.platform,
      root,
    )).toBe(join(root, "Orchestra Dev"))
    expect(() => resolveOrchestraDataDirectory(
      "Orchestra",
      { ORCHESTRA_DATA_DIRECTORY: "relative" } as NodeJS.ProcessEnv,
      process.platform,
      root,
    )).toThrow("must be absolute")
  })

  test("rejects filesystem-root overrides before filesystem access", () => {
    const posixEnv = {
      ORCHESTRA_DATA_DIRECTORY: "/",
    } as NodeJS.ProcessEnv
    expect(() => resolveOrchestraDataDirectory(
      "Orchestra",
      posixEnv,
      "linux",
      "/home/test",
    )).toThrow("filesystem root")
    expect(() => resolveOrchestraDataDirectory(
      "Orchestra Dev",
      posixEnv,
      "linux",
      "/home/test",
    )).toThrow("filesystem root")

    for (const root of ["C:\\", "C:/", "\\\\server\\share", "\\\\server\\share\\"]) {
      expect(() => resolveOrchestraDataDirectory(
        "Orchestra",
        { ORCHESTRA_DATA_DIRECTORY: root } as NodeJS.ProcessEnv,
        "win32",
        "C:\\Users\\test",
      )).toThrow("filesystem root")
    }
  })

  test("creates and verifies owner-only directory and database permissions", async () => {
    const root = await temporaryRoot()
    const directory = join(root, "private", "data")
    expect(await ensurePrivateDirectory(directory)).toBe(directory)
    const database = await ensurePrivateDatabaseFile(join(directory, "team-runs.sqlite"))
    const dirMode = (await lstat(directory)).mode & 0o777
    const fileMode = (await lstat(database)).mode & 0o777
    if (process.platform !== "win32") {
      expect(dirMode).toBe(0o700)
      expect(fileMode).toBe(0o600)
    } else {
      await expectWindowsAcl(directory, true)
      await expectWindowsAcl(database, false)
    }
  }, windowsTestTimeout)

  test("rejects symlinked and known cloud-synchronized paths", async () => {
    const root = await temporaryRoot()
    const target = join(root, "target")
    await ensurePrivateDirectory(target)
    const link = join(root, "linked")
    await symlink(target, link)
    await expect(ensurePrivateDirectory(link)).rejects.toThrow("Symlinked")
    const linkedFile = join(root, "linked.sqlite")
    await writeFile(join(target, "real.sqlite"), "")
    await symlink(join(target, "real.sqlite"), linkedFile)
    await expect(ensurePrivateDatabaseFile(linkedFile)).rejects.toThrow("Symlinked")
    const cloudEnv = {
      ORCHESTRA_DATA_DIRECTORY: join(root, "Library", "CloudStorage", "Drive"),
    } as NodeJS.ProcessEnv
    expect(() => resolveOrchestraDataDirectory(
      "Orchestra",
      cloudEnv,
      process.platform,
      root,
    )).toThrow("Cloud-synchronized")
  }, windowsTestTimeout)

  test("repairs an existing directory's broad POSIX mode before verifying it", async () => {
    if (process.platform === "win32") return
    const root = await temporaryRoot()
    const directory = join(root, "broad")
    await ensurePrivateDirectory(directory)
    await chmod(directory, 0o777)
    await ensurePrivateDirectory(directory)
    expect((await lstat(directory)).mode & 0o777).toBe(0o700)
  })
})
