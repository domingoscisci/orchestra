import { createRequire } from "node:module";
var __create = Object.create;
var __getProtoOf = Object.getPrototypeOf;
var __defProp = Object.defineProperty;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __toESM = (mod, isNodeMode, target) => {
  target = mod != null ? __create(__getProtoOf(mod)) : {};
  const to = isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target;
  for (let key of __getOwnPropNames(mod))
    if (!__hasOwnProp.call(to, key))
      __defProp(to, key, {
        get: () => mod[key],
        enumerable: true
      });
  return to;
};
var __require = /* @__PURE__ */ createRequire(import.meta.url);

// service/main.ts
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join as join2 } from "node:path";

// src/build-info.ts
var BUILD_INFO = {
  toolNamespace: "orchestra",
  dataDirectoryName: "Orchestra"
};

// src/data-directory.ts
import { execFile as execFileCallback } from "node:child_process";
import {
  chmod,
  lstat,
  mkdir,
  open,
  realpath,
  stat
} from "node:fs/promises";
import { homedir, platform } from "node:os";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  parse,
  posix,
  relative,
  resolve,
  sep,
  win32
} from "node:path";
import { promisify } from "node:util";
var execFile = promisify(execFileCallback);
var knownCloudPath = /(?:^|[\\/])(?:cloudstorage|cloud files|icloud drive|mobile documents|onedrive(?: - [^\\/]+)?|dropbox|google drive[^\\/]*|box(?: sync)?)(?:[\\/]|$)/i;
var localLinuxFilesystems = new Set([
  "ext2",
  "ext3",
  "ext4",
  "xfs",
  "btrfs",
  "f2fs",
  "zfs",
  "tmpfs",
  "overlay"
]);
var powershellTimeout = 1e4;
function resolveOrchestraDataDirectory(directoryName, env = process.env, os = platform(), home = homedir()) {
  const paths = os === "win32" ? win32 : posix;
  let path;
  if (env.ORCHESTRA_DATA_DIRECTORY) {
    if (!paths.isAbsolute(env.ORCHESTRA_DATA_DIRECTORY)) {
      throw new Error("ORCHESTRA_DATA_DIRECTORY must be absolute");
    }
    const override = paths.resolve(env.ORCHESTRA_DATA_DIRECTORY);
    if (override === paths.parse(override).root) {
      throw new Error("ORCHESTRA_DATA_DIRECTORY must not be a filesystem root");
    }
    path = directoryName === "Orchestra" ? env.ORCHESTRA_DATA_DIRECTORY : join(env.ORCHESTRA_DATA_DIRECTORY, directoryName);
  } else if (os === "darwin") {
    path = join(home, "Library", "Application Support", directoryName);
  } else if (os === "win32") {
    const base = env.APPDATA ?? join(home, "AppData", "Roaming");
    if (!paths.isAbsolute(base))
      throw new Error("Application data path must be absolute");
    path = join(base, directoryName);
  } else if (os === "linux") {
    const base = env.XDG_DATA_HOME ?? join(home, ".local", "share");
    if (!paths.isAbsolute(base))
      throw new Error("XDG_DATA_HOME must be absolute");
    path = join(base, directoryName.toLowerCase().replaceAll(" ", "-"));
  } else {
    throw new Error(`Unsupported operating system: ${os}`);
  }
  if (knownCloudPath.test(path)) {
    throw new Error("Cloud-synchronized data directories are unsupported");
  }
  const resolved = paths.resolve(path);
  if (resolved === paths.parse(resolved).root) {
    throw new Error("Orchestra data directory must not be a filesystem root");
  }
  return os === process.platform ? resolve(resolved) : resolved;
}
function samePath(left, right) {
  const a = resolve(left);
  const b = resolve(right);
  return platform() === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function assertCurrentOwner(uid) {
  const currentUid = typeof process.getuid === "function" ? process.getuid() : undefined;
  if (currentUid !== undefined && uid !== currentUid) {
    throw new Error("Orchestra storage is not owned by the current user");
  }
}
function assertPrivateMode(mode, expected) {
  if (platform() !== "win32" && (mode & 511) !== expected) {
    if (expected === 384) {
      throw new Error("SQLite database permissions are not owner-only");
    }
    throw new Error("Orchestra storage directory permissions are not owner-only");
  }
}
async function checkLocalFilesystem(path) {
  if (knownCloudPath.test(path)) {
    throw new Error("Cloud-synchronized data directories are unsupported");
  }
  if (platform() === "linux") {
    const { readFile } = await import("node:fs/promises");
    const mounts = await readFile("/proc/self/mountinfo", "utf8");
    const target = resolve(path);
    const mount = mounts.split(`
`).map((line) => {
      const [before, after] = line.split(" - ");
      const fields = before?.split(" ");
      const type = after?.split(" ")[0];
      const point = fields?.[4]?.replace(/\\040/g, " ").replace(/\\134/g, "\\");
      return point && type ? { point, type } : undefined;
    }).filter((entry) => !!entry && (target === entry.point || target.startsWith(entry.point.endsWith(sep) ? entry.point : `${entry.point}${sep}`))).sort((a, b) => b.point.length - a.point.length)[0];
    if (!mount || !localLinuxFilesystems.has(mount.type)) {
      throw new Error("Unsupported or non-local filesystem");
    }
    return;
  }
  if (platform() === "darwin") {
    const { stdout } = await execFile("mount");
    let target = resolve(path);
    if (target.startsWith("/private/")) {
      target = join("/System/Volumes/Data", target.slice(1));
    } else if (target.startsWith("/Users/")) {
      target = join("/System/Volumes/Data", target);
    }
    const mounts = stdout.split(`
`).map((line) => {
      const match = line.match(/^.+ on (.+) \(([^)]*)\)$/);
      return match ? { point: match[1], flags: match[2] } : undefined;
    }).filter((entry) => !!entry && (target === entry.point || target.startsWith(`${entry.point}${sep}`))).sort((a, b) => b.point.length - a.point.length);
    const selected = mounts[0];
    if (!selected || !/(?:^|,\s*)local(?:,|$)/.test(selected.flags) || !/^(?:apfs|hfs|ufs)(?:,|$)/.test(selected.flags)) {
      throw new Error("Unsupported or non-local filesystem");
    }
    return;
  }
  if (platform() === "win32") {
    const drive = parse(path).root.replace(/[\\/]+$/, "");
    const script = [
      "$v = Get-Volume -DriveLetter $env:ORCHESTRA_DRIVE -ErrorAction Stop",
      "if ($v.DriveType -ne 'Fixed') { exit 9 }"
    ].join("; ");
    await execFile("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      script
    ], {
      env: { ...process.env, ORCHESTRA_DRIVE: drive.replace(":", "") },
      timeout: powershellTimeout
    });
    return;
  }
  throw new Error("Unsupported operating system");
}
async function windowsIdentity() {
  const { stdout } = await execFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    "[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value"
  ], { timeout: powershellTimeout });
  const sid = stdout.trim();
  if (!/^S-1-\d+(?:-\d+)+$/.test(sid)) {
    throw new Error("Could not verify current Windows user");
  }
  return sid;
}
async function setAndVerifyWindowsAcl(path, directory, sid) {
  const rule = directory ? "$r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'ContainerInherit,ObjectInherit', 'None', 'Allow')" : "$r = New-Object System.Security.AccessControl.FileSystemAccessRule($s, 'FullControl', 'Allow')";
  const type = directory ? "System.Security.AccessControl.DirectorySecurity" : "System.Security.AccessControl.FileSecurity";
  const infoType = directory ? "System.IO.DirectoryInfo" : "System.IO.FileInfo";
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
    "if (-not $v.AreAccessRulesProtected -or $v.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -ne $s.Value -or $rules.Count -ne 1 -or $rules[0].IdentityReference.Value -ne $s.Value -or $rules[0].AccessControlType -ne 'Allow' -or (($rules[0].FileSystemRights -band [System.Security.AccessControl.FileSystemRights]::FullControl) -ne [System.Security.AccessControl.FileSystemRights]::FullControl)) { exit 10 }"
  ].join("; ");
  await execFile("powershell.exe", [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    script
  ], {
    env: {
      ...process.env,
      ORCHESTRA_ACL_PATH: path,
      ORCHESTRA_ACL_SID: sid
    },
    timeout: powershellTimeout
  });
}
async function rejectSymlinkPath(path) {
  const absolute = resolve(path);
  const root = parse(absolute).root;
  let current = root;
  for (const part of relative(root, absolute).split(sep).filter(Boolean)) {
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink())
        throw new Error("Symlinked Orchestra storage is unsupported");
    } catch (error) {
      if (error.code !== "ENOENT")
        throw error;
    }
  }
}
async function nearestExistingPath(path) {
  let current = resolve(path);
  for (;; ) {
    try {
      await lstat(current);
      return current;
    } catch (error) {
      if (error.code !== "ENOENT")
        throw error;
      const parent = dirname(current);
      if (parent === current)
        throw error;
      current = parent;
    }
  }
}
async function ensurePrivateDirectory(path) {
  if (!isAbsolute(path))
    throw new Error("Orchestra data path must be absolute");
  await rejectSymlinkPath(path);
  const absolute = resolve(path);
  await checkLocalFilesystem(await nearestExistingPath(absolute));
  await mkdir(absolute, { recursive: true, mode: 448 });
  await rejectSymlinkPath(absolute);
  const canonical = await realpath(absolute);
  if (!samePath(canonical, absolute))
    throw new Error("Orchestra data path is not canonical");
  const info = await lstat(absolute);
  if (!info.isDirectory() || info.isSymbolicLink()) {
    throw new Error("Orchestra data path must be a real directory");
  }
  assertCurrentOwner(info.uid);
  await chmod(absolute, 448);
  const verified = await stat(absolute);
  assertCurrentOwner(verified.uid);
  assertPrivateMode(verified.mode, 448);
  if (platform() === "win32") {
    await setAndVerifyWindowsAcl(absolute, true, await windowsIdentity());
  }
  return canonical;
}

// service/policy.ts
var MAX_RESPONSE_BYTES = 1024 * 1024;
var SESSION_ID = /^[A-Za-z0-9_-]{1,128}$/;
var TASK_ID = /^TASK-[0-9a-f]{6}$/;
var ACTIVATION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

class ResponseTooLargeError extends Error {
  constructor() {
    super("Upstream response exceeds the relay limit");
  }
}
function allowedPath(method, url) {
  if (method !== "GET" || !url)
    return;
  const activation = url.match(/^\/v1\/activations\/([^/]+)$/);
  if (activation && ACTIVATION_ID.test(activation[1])) {
    return `/v1/activations/${activation[1]}`;
  }
  const session = url.match(/^\/v1\/sessions\/([^/]+)\/(team|board|audit)$/);
  if (session && SESSION_ID.test(session[1])) {
    return url;
  }
  const task = url.match(/^\/v1\/sessions\/([^/]+)\/tasks\/([^/]+)$/);
  if (task && SESSION_ID.test(task[1]) && TASK_ID.test(task[2])) {
    return url;
  }
  return;
}
async function readBoundedBody(response, max = MAX_RESPONSE_BYTES) {
  const length = response.headers.get("content-length");
  if (length && Number(length) > max) {
    await response.body?.cancel().catch(() => {});
    throw new ResponseTooLargeError;
  }
  if (!response.body)
    return "";
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    for (;; ) {
      const { done, value } = await reader.read();
      if (done)
        break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        throw new ResponseTooLargeError;
      }
      chunks.push(value);
    }
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

// service/main.ts
var port = Number(process.env.OPENCHAMBER_SERVICE_PORT);
var serviceToken = process.env.OPENCHAMBER_SERVICE_TOKEN;
if (!Number.isInteger(port) || !serviceToken) {
  throw new Error("Missing OpenChamber service credentials");
}
var dataDirectory = await ensurePrivateDirectory(resolveOrchestraDataDirectory(BUILD_INFO.dataDirectoryName));
var discoveryPath = join2(dataDirectory, "activation-service.json");
function constantTimeEqual(actual, expected) {
  const left = createHash("sha256").update(actual ?? "").digest();
  const right = createHash("sha256").update(expected).digest();
  return timingSafeEqual(left, right);
}
var server = createServer({
  headersTimeout: 4000,
  requestTimeout: 5000,
  timeout: 5000,
  connectionsCheckingInterval: 1000
}, async (request, response) => {
  const contentLength = Number(request.headers["content-length"] ?? 0);
  if (request.headers["transfer-encoding"] || contentLength > 0) {
    response.shouldKeepAlive = false;
    response.writeHead(400, { connection: "close" }).end();
    request.resume();
    return;
  }
  if (!constantTimeEqual(request.headers.authorization, `Bearer ${serviceToken}`)) {
    response.writeHead(401).end();
    return;
  }
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" }).end('{"ready":true}');
    return;
  }
  const path = allowedPath(request.method, request.url);
  if (!path) {
    response.writeHead(404).end();
    return;
  }
  try {
    const discovery = JSON.parse(await readFile(discoveryPath, "utf8"));
    const endpoint = discovery.url && new URL(discovery.url);
    if (!endpoint || endpoint.protocol !== "http:" || endpoint.hostname !== "127.0.0.1" || !endpoint.port || endpoint.pathname !== "/" || !discovery.token) {
      response.writeHead(503).end();
      return;
    }
    const upstream = await fetch(`${endpoint.origin}${path}`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${discovery.token}`
      },
      signal: AbortSignal.timeout(2000)
    });
    if (upstream.status >= 500) {
      await upstream.body?.cancel().catch(() => {});
      response.writeHead(502, {
        "content-type": "application/json",
        "cache-control": "no-store"
      }).end('{"error":"upstream_error"}');
      return;
    }
    let body;
    try {
      body = await readBoundedBody(upstream);
    } catch (error) {
      if (!(error instanceof ResponseTooLargeError))
        throw error;
      response.writeHead(502, {
        "content-type": "application/json",
        "cache-control": "no-store"
      }).end('{"error":"upstream_too_large"}');
      return;
    }
    response.writeHead(upstream.status, {
      "content-type": "application/json",
      "cache-control": "no-store"
    }).end(body);
  } catch {
    response.writeHead(503, { "content-type": "application/json" }).end('{"error":"service_unavailable"}');
  }
});
server.on("timeout", (socket) => socket.destroy());
server.listen(port, "127.0.0.1");
