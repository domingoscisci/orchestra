import { execFile as execFileCallback } from "node:child_process"
import {
  chmod,
  lstat,
  mkdir,
  open,
  realpath,
  stat,
} from "node:fs/promises"
import { homedir, platform } from "node:os"
import {
  basename, dirname, isAbsolute, join, parse, posix, relative, resolve, sep,
  win32,
} from "node:path"
import { promisify } from "node:util"

const execFile = promisify(execFileCallback)
const knownCloudPath = /(?:^|[\\/])(?:cloudstorage|cloud files|icloud drive|mobile documents|onedrive(?: - [^\\/]+)?|dropbox|google drive[^\\/]*|box(?: sync)?)(?:[\\/]|$)/i
const localLinuxFilesystems = new Set([
  "ext2", "ext3", "ext4", "xfs", "btrfs", "f2fs", "zfs", "tmpfs", "overlay",
])
const powershellTimeout = 10_000

export function resolveOrchestraDataDirectory(
  directoryName: string,
  env: NodeJS.ProcessEnv = process.env,
  os = platform(),
  home = homedir(),
) {
  const paths = os === "win32" ? win32 : posix
  let path: string
  if (env.ORCHESTRA_DATA_DIRECTORY) {
    if (!paths.isAbsolute(env.ORCHESTRA_DATA_DIRECTORY)) {
      throw new Error("ORCHESTRA_DATA_DIRECTORY must be absolute")
    }
    const override = paths.resolve(env.ORCHESTRA_DATA_DIRECTORY)
    if (override === paths.parse(override).root) {
      throw new Error("ORCHESTRA_DATA_DIRECTORY must not be a filesystem root")
    }
    path = directoryName === "Orchestra"
      ? env.ORCHESTRA_DATA_DIRECTORY
      : join(env.ORCHESTRA_DATA_DIRECTORY, directoryName)
  } else if (os === "darwin") {
    path = join(home, "Library", "Application Support", directoryName)
  } else if (os === "win32") {
    const base = env.APPDATA ?? join(home, "AppData", "Roaming")
    if (!paths.isAbsolute(base)) throw new Error("Application data path must be absolute")
    path = join(base, directoryName)
  } else if (os === "linux") {
    const base = env.XDG_DATA_HOME ?? join(home, ".local", "share")
    if (!paths.isAbsolute(base)) throw new Error("XDG_DATA_HOME must be absolute")
    path = join(base, directoryName.toLowerCase().replaceAll(" ", "-"))
  } else {
    throw new Error(`Unsupported operating system: ${os}`)
  }
  if (knownCloudPath.test(path)) {
    throw new Error("Cloud-synchronized data directories are unsupported")
  }
  const resolved = paths.resolve(path)
  if (resolved === paths.parse(resolved).root) {
    throw new Error("Orchestra data directory must not be a filesystem root")
  }
  return os === process.platform ? resolve(resolved) : resolved
}

function samePath(left: string, right: string) {
  const a = resolve(left)
  const b = resolve(right)
  return platform() === "win32"
    ? a.toLowerCase() === b.toLowerCase()
    : a === b
}

function assertCurrentOwner(uid: number | undefined) {
  const currentUid = typeof process.getuid === "function" ? process.getuid() : undefined
  if (currentUid !== undefined && uid !== currentUid) {
    throw new Error("Orchestra storage is not owned by the current user")
  }
}

function assertPrivateMode(mode: number, expected: number) {
  if (platform() !== "win32" && (mode & 0o777) !== expected) {
    if (expected === 0o600) {
      throw new Error("SQLite database permissions are not owner-only")
    }
    throw new Error("Orchestra storage directory permissions are not owner-only")
  }
}

async function checkLocalFilesystem(path: string) {
  if (knownCloudPath.test(path)) {
    throw new Error("Cloud-synchronized data directories are unsupported")
  }
  if (platform() === "linux") {
    const { readFile } = await import("node:fs/promises")
    const mounts = await readFile("/proc/self/mountinfo", "utf8")
    const target = resolve(path)
    const mount = mounts.split("\n")
      .map((line) => {
        const [before, after] = line.split(" - ")
        const fields = before?.split(" ")
        const type = after?.split(" ")[0]
        const point = fields?.[4]?.replace(/\\040/g, " ").replace(/\\134/g, "\\")
        return point && type ? { point, type } : undefined
      })
      .filter((entry): entry is { point: string; type: string } =>
        !!entry && (
          target === entry.point ||
          target.startsWith(entry.point.endsWith(sep)
            ? entry.point
            : `${entry.point}${sep}`)
        ),
      )
      .sort((a, b) => b.point.length - a.point.length)[0]
    if (!mount || !localLinuxFilesystems.has(mount.type)) {
      throw new Error("Unsupported or non-local filesystem")
    }
    return
  }
  if (platform() === "darwin") {
    const { stdout } = await execFile("mount")
    let target = resolve(path)
    if (target.startsWith("/private/")) {
      target = join("/System/Volumes/Data", target.slice(1))
    } else if (target.startsWith("/Users/")) {
      target = join("/System/Volumes/Data", target)
    }
    const mounts = stdout.split("\n")
      .map((line) => {
        const match = line.match(/^.+ on (.+) \(([^)]*)\)$/)
        return match ? { point: match[1], flags: match[2] } : undefined
      })
      .filter((entry): entry is { point: string; flags: string } =>
        !!entry && (target === entry.point || target.startsWith(`${entry.point}${sep}`)),
      )
      .sort((a, b) => b.point.length - a.point.length)
    const selected = mounts[0]
    if (!selected || !/(?:^|,\s*)local(?:,|$)/.test(selected.flags) ||
      !/^(?:apfs|hfs|ufs)(?:,|$)/.test(selected.flags)) {
      throw new Error("Unsupported or non-local filesystem")
    }
    return
  }
  if (platform() === "win32") {
    const drive = parse(path).root.replace(/[\\/]+$/, "")
    const script = [
      "$v = Get-Volume -DriveLetter $env:ORCHESTRA_DRIVE -ErrorAction Stop",
      "if ($v.DriveType -ne 'Fixed') { exit 9 }",
    ].join("; ")
    await execFile("powershell.exe", [
      "-NoProfile", "-NonInteractive", "-Command", script,
    ], {
      env: { ...process.env, ORCHESTRA_DRIVE: drive.replace(":", "") },
      timeout: powershellTimeout,
    })
    return
  }
  throw new Error("Unsupported operating system")
}

async function windowsIdentity() {
  const { stdout } = await execFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value",
  ], { timeout: powershellTimeout })
  const sid = stdout.trim()
  if (!/^S-1-\d+(?:-\d+)+$/.test(sid)) {
    throw new Error("Could not verify current Windows user")
  }
  return sid
}

async function setAndVerifyWindowsAcl(path: string, directory: boolean, sid: string) {
  const rule = directory
    ? "$r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')"
    : "$r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'Allow')"
  const type = directory
    ? "System.Security.AccessControl.DirectorySecurity"
    : "System.Security.AccessControl.FileSecurity"
  const infoType = directory ? "System.IO.DirectoryInfo" : "System.IO.FileInfo"
  const script = [
    "$p = $env:ORCHESTRA_ACL_PATH",
    "$s = New-Object System.Security.Principal.SecurityIdentifier($env:ORCHESTRA_ACL_SID)",
    `$i = New-Object ${infoType}($p)`,
    `$a = New-Object ${type}`,
    "$a.SetAccessRuleProtection($true, $false)",
    "$old = $i.GetAccessControl()",
    "if ($old.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $s.Value) { exit 11 }",
    "$a.SetOwner($s)",
    rule,
    "[void]$a.AddAccessRule($r)",
    "$i.SetAccessControl($a)",
    "$v = $i.GetAccessControl()",
    "$rules = @($v.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier]))",
    "if (-not $v.AreAccessRulesProtected -or $v.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $s.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $s.Value -or $rules[0].AccessControlType -ne 'Allow' -or (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl)) { exit 10 }",
  ].join("; ")
  await execFile("powershell.exe", [
    "-NoProfile", "-NonInteractive", "-Command", script,
  ], {
    env: {
      ...process.env,
      ORCHESTRA_ACL_PATH: path,
      ORCHESTRA_ACL_SID: sid,
    },
    timeout: powershellTimeout,
  })
}

async function rejectSymlinkPath(path: string) {
  const absolute = resolve(path)
  const root = parse(absolute).root
  let current = root
  for (const part of relative(root, absolute).split(sep).filter(Boolean)) {
    current = join(current, part)
    try {
      const info = await lstat(current)
      if (info.isSymbolicLink()) throw new Error("Symlinked Orchestra storage is unsupported")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
    }
  }
}

async function nearestExistingPath(path: string) {
  let current = resolve(path)
  for (;;) {
    try {
      await lstat(current)
      return current
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
      const parent = dirname(current)
      if (parent === current) throw error
      current = parent
    }
  }
}

export async function ensurePrivateDirectory(path: string) {
  if (!isAbsolute(path)) throw new Error("Orchestra data path must be absolute")
  await rejectSymlinkPath(path)
  const absolute = resolve(path)
  await checkLocalFilesystem(await nearestExistingPath(absolute))
  await mkdir(absolute, { recursive: true, mode: 0o700 })
  await rejectSymlinkPath(absolute)
  const canonical = await realpath(absolute)
  if (!samePath(canonical, absolute)) throw new Error("Orchestra data path is not canonical")
  const info = await lstat(absolute)
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Orchestra data path must be a real directory")
  }
  assertCurrentOwner(info.uid)
  await chmod(absolute, 0o700)
  const verified = await stat(absolute)
  assertCurrentOwner(verified.uid)
  assertPrivateMode(verified.mode, 0o700)
  if (platform() === "win32") {
    await setAndVerifyWindowsAcl(absolute, true, await windowsIdentity())
  }
  return canonical
}

export async function ensurePrivateDatabaseFile(path: string) {
  if (!isAbsolute(path) || path === parse(path).root) {
    throw new Error("SQLite database path must be an absolute file path")
  }
  const directory = await ensurePrivateDirectory(dirname(path))
  const canonicalPath = join(directory, basename(path))
  await rejectSymlinkPath(canonicalPath)
  try {
    const handle = await open(canonicalPath, "wx", 0o600)
    await handle.close()
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
  }
  const info = await lstat(canonicalPath)
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) {
    throw new Error("SQLite database must be a regular file")
  }
  assertCurrentOwner(info.uid)
  await chmod(canonicalPath, 0o600)
  const verified = await stat(canonicalPath)
  assertCurrentOwner(verified.uid)
  assertPrivateMode(verified.mode, 0o600)
  if (platform() === "win32") {
    await setAndVerifyWindowsAcl(
      canonicalPath,
      false,
      await windowsIdentity(),
    )
  }
  return canonicalPath
}
