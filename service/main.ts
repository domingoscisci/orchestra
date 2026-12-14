import { createHash, timingSafeEqual } from "node:crypto"
import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { BUILD_INFO } from "../src/build-info"
import {
  ensurePrivateDirectory,
  resolveOrchestraDataDirectory,
} from "../src/data-directory"
import {
  allowedPath,
  MAX_WAIT_REQUEST_BYTES,
  readBoundedBody,
  RequestTooLargeError,
  ResponseTooLargeError,
} from "./policy"

const port = Number(process.env.OPENCHAMBER_SERVICE_PORT)
const serviceToken = process.env.OPENCHAMBER_SERVICE_TOKEN
if (!Number.isInteger(port) || !serviceToken) {
  throw new Error("Missing OpenChamber service credentials")
}

const dataDirectory = await ensurePrivateDirectory(
  resolveOrchestraDataDirectory(BUILD_INFO.dataDirectoryName),
)
const discoveryPath = join(dataDirectory, "activation-service.json")
// Hash both sides so the comparison is constant-time and length-independent.
function constantTimeEqual(actual: string | null | undefined, expected: string) {
  const left = createHash("sha256").update(actual ?? "").digest()
  const right = createHash("sha256").update(expected).digest()
  return timingSafeEqual(left, right)
}
const server = createServer({
  headersTimeout: 4_000,
  requestTimeout: 5_000,
  timeout: 5_000,
  connectionsCheckingInterval: 1_000,
}, async (request, response) => {
  const contentLength = Number(request.headers["content-length"] ?? 0)
  const isWaitRequest = request.method === "POST" &&
    (request.url === "/waits/start" || request.url === "/waits/check")
  if ((request.headers["transfer-encoding"] && !isWaitRequest) ||
    (contentLength > 0 && !isWaitRequest)) {
    response.shouldKeepAlive = false
    response.writeHead(400, { connection: "close" }).end()
    request.resume()
    return
  }
  if (!constantTimeEqual(request.headers.authorization, `Bearer ${serviceToken}`)) {
    response.writeHead(401).end()
    return
  }
  if (request.method === "GET" && request.url === "/health") {
    response.writeHead(200, { "content-type": "application/json" })
      .end('{"ready":true}')
    return
  }
  const path = allowedPath(request.method, request.url)
  if (!path) {
    response.writeHead(404).end()
    return
  }

  try {
    const discovery = JSON.parse(await readFile(discoveryPath, "utf8")) as {
      url?: string
      token?: string
    }
    const endpoint = discovery.url && new URL(discovery.url)
    if (!endpoint || endpoint.protocol !== "http:" ||
      endpoint.hostname !== "127.0.0.1" || !endpoint.port ||
      endpoint.pathname !== "/" || !discovery.token) {
      response.writeHead(503).end()
      return
    }
    const requestBody = isWaitRequest
      ? await readBoundedRequest(request, MAX_WAIT_REQUEST_BYTES)
      : undefined
    const upstream = await fetch(
      `${endpoint.origin}${path}`,
      {
        method: isWaitRequest ? "POST" : "GET",
        headers: {
          authorization: `Bearer ${discovery.token}`,
          ...(isWaitRequest ? { "content-type": "application/json" } : {}),
        },
        ...(requestBody !== undefined ? { body: requestBody } : {}),
        // The timeout aborts the relay fetch itself; the plugin route has its
        // own shorter deadline so a hung host call cannot hold the socket.
        signal: AbortSignal.timeout(2000),
      },
    )
    if (upstream.status >= 500) {
      await upstream.body?.cancel().catch(() => {})
      response.writeHead(502, {
        "content-type": "application/json",
        "cache-control": "no-store",
      }).end('{"error":"upstream_error"}')
      return
    }
    let body: string
    try {
      body = await readBoundedBody(upstream)
    } catch (error) {
      if (!(error instanceof ResponseTooLargeError)) throw error
      response.writeHead(502, {
        "content-type": "application/json",
        "cache-control": "no-store",
      }).end('{"error":"upstream_too_large"}')
      return
    }
    response.writeHead(upstream.status, {
      "content-type": "application/json",
      "cache-control": "no-store",
    }).end(body)
  } catch (error) {
    if (error instanceof RequestTooLargeError) {
      response.writeHead(413, { "content-type": "application/json" })
        .end('{"error":"request_too_large"}')
      return
    }
    response.writeHead(503, { "content-type": "application/json" })
      .end('{"error":"service_unavailable"}')
  }
})
server.on("timeout", (socket) => socket.destroy())

server.listen(port, "127.0.0.1")

async function readBoundedRequest(
  request: AsyncIterable<Uint8Array> & { resume(): void },
  max: number,
) {
  const chunks: Uint8Array[] = []
  let length = 0
  for await (const chunk of request) {
    length += chunk.byteLength
    if (length > max) {
      request.resume()
      throw new RequestTooLargeError()
    }
    chunks.push(chunk)
  }
  const body = new Uint8Array(length)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}
