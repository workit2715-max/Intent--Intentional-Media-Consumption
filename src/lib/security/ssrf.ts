import dns from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import net from "node:net";

export class UnsafeUrlError extends Error {
  constructor(
    public readonly code:
      | "INVALID_URL"
      | "UNSAFE_PROTOCOL"
      | "UNSAFE_PORT"
      | "CREDENTIALS_NOT_ALLOWED"
      | "PRIVATE_NETWORK"
      | "DNS_RESOLUTION_FAILED"
      | "TOO_MANY_REDIRECTS"
      | "FETCH_FAILED"
      | "RESPONSE_TOO_LARGE",
    message: string
  ) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

export interface PinnedIpAddress {
  address: string;
  family: 4 | 6;
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
]);

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) {
    return null;
  }
  return ((parts[0]! << 24) | (parts[1]! << 16) | (parts[2]! << 8) | parts[3]!) >>> 0;
}

function isForbiddenIpv4Int(v: number): boolean {
  const first = (v >>> 24) & 0xff;
  const second = (v >>> 16) & 0xff;
  const third = (v >>> 8) & 0xff;

  if (first === 0) return true; // 0.0.0.0/8 current network
  if (first === 10) return true; // 10.0.0.0/8 RFC1918
  if (first === 100 && second >= 64 && second <= 127) return true; // 100.64.0.0/10 CGNAT
  if (first === 127) return true; // 127.0.0.0/8 loopback
  if (first === 169 && second === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (first === 172 && second >= 16 && second <= 31) return true; // 172.16.0.0/12 RFC1918
  if (first === 192 && second === 0 && third === 0) return true; // 192.0.0.0/24 IETF protocol assignments
  if (first === 192 && second === 0 && third === 2) return true; // 192.0.2.0/24 TEST-NET-1
  if (first === 192 && second === 88 && third === 99) return true; // 192.88.99.0/24 6to4 relay anycast
  if (first === 192 && second === 168) return true; // 192.168.0.0/16 RFC1918
  if (first === 198 && (second === 18 || second === 19)) return true; // 198.18.0.0/15 benchmarking
  if (first === 198 && second === 51 && third === 100) return true; // 198.51.100.0/24 TEST-NET-2
  if (first === 203 && second === 0 && third === 113) return true; // 203.0.113.0/24 TEST-NET-3
  if (first >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved & broadcast
  return false;
}

function parseIpv6Words(raw: string): number[] | null {
  if (net.isIP(raw) !== 6) return null;

  let addr = raw.toLowerCase();
  const lastColon = addr.lastIndexOf(":");
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes(".")) {
    const v4Int = ipv4ToInt(addr.slice(lastColon + 1));
    if (v4Int === null) return null;
    const hi = ((v4Int >>> 16) & 0xffff).toString(16);
    const lo = (v4Int & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = addr.split("::");
  if (halves.length > 2) return null;

  const parsePart = (part: string): number[] | null => {
    if (!part) return [];
    const segs = part.split(":");
    const words: number[] = [];
    for (const s of segs) {
      if (!/^[0-9a-f]{1,4}$/.test(s)) return null;
      words.push(parseInt(s, 16));
    }
    return words;
  };

  const left = parsePart(halves[0] ?? "");
  const right = halves.length === 2 ? parsePart(halves[1] ?? "") : [];
  if (!left || !right) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isForbiddenIpv6(ip: string): boolean {
  const words = parseIpv6Words(ip);
  if (!words) return true;

  // ::/128 (unspecified) & ::1/128 (loopback) & deprecated ::/96 (IPv4-compatible)
  if (words.slice(0, 6).every((w) => w === 0)) {
    return true;
  }

  // ::ffff:0:0/96 (IPv4-mapped IPv6 in any dotted or hex representation)
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    const embeddedV4 = ((words[6]! << 16) | words[7]!) >>> 0;
    return isForbiddenIpv4Int(embeddedV4);
  }

  // 64:ff9b::/96 (NAT64 well-known) & 64:ff9b:1::/48 (NAT64 local-use)
  if (words[0] === 0x0064 && words[1] === 0xff9b) {
    if (words[2] === 0x0001) return true;
    if (words.slice(2, 6).every((w) => w === 0)) {
      const embeddedV4 = ((words[6]! << 16) | words[7]!) >>> 0;
      return isForbiddenIpv4Int(embeddedV4);
    }
  }

  // 100::/64 (Discard-Only RFC 6666)
  if (words[0] === 0x0100 && words[1] === 0 && words[2] === 0 && words[3] === 0) {
    return true;
  }

  // 2001::/32 (Teredo), 2001:2::/48 (Benchmarking), 2001:db8::/32 (Documentation)
  if (words[0] === 0x2001) {
    if (words[1] === 0x0000) return true;
    if (words[1] === 0x0002 && words[2] === 0x0000) return true;
    if (words[1] === 0x0db8) return true;
  }

  // 2002::/16 (Deprecated 6to4)
  if (words[0] === 0x2002) {
    return true;
  }

  // fc00::/7 (Unique Local), fe80::/10 (Link-Local), fec0::/10 (Site-Local), ff00::/8 (Multicast)
  if ((words[0]! & 0xfe00) === 0xfc00) return true;
  if ((words[0]! & 0xffc0) === 0xfe80) return true;
  if ((words[0]! & 0xffc0) === 0xfec0) return true;
  if ((words[0]! & 0xff00) === 0xff00) return true;

  return false;
}

/**
 * Returns true if the given IPv4/IPv6 address belongs to any loopback, private,
 * link-local, metadata, documentation, benchmarking, tunnel, or reserved range.
 */
export function isForbiddenIpAddress(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const zoneRemoved = ip.split("%")[0] ?? ip;
  const version = net.isIP(zoneRemoved);

  if (version === 4) {
    const v4Int = ipv4ToInt(zoneRemoved);
    return v4Int === null || isForbiddenIpv4Int(v4Int);
  }

  if (version === 6) {
    return isForbiddenIpv6(zoneRemoved);
  }

  return true;
}

function normalizeAndValidatePort(parsed: URL): void {
  if (!parsed.port) return;
  const allowed =
    (parsed.protocol === "http:" && parsed.port === "80") ||
    (parsed.protocol === "https:" && parsed.port === "443");
  if (!allowed) {
    throw new UnsafeUrlError(
      "UNSAFE_PORT",
      "Only standard ports 80 (http) and 443 (https) are allowed."
    );
  }
}

/**
 * Parses, SSRF-validates, and DNS-pins an external URL, returning both the URL
 * and the exact validated IP address to use for the outbound TCP connection.
 */
export async function resolveAndValidateExternalUrl(
  rawUrl: string,
  lookupFn: (hostname: string) => Promise<Array<{ address: string }>> = (host) =>
    dns.lookup(host, { all: true })
): Promise<{ url: URL; pinnedIp: PinnedIpAddress }> {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new UnsafeUrlError("INVALID_URL", "Enter a valid http:// or https:// URL.");
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new UnsafeUrlError("INVALID_URL", "Invalid URL syntax.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeUrlError(
      "UNSAFE_PROTOCOL",
      "Only http:// and https:// links are allowed."
    );
  }

  if (parsed.username || parsed.password) {
    throw new UnsafeUrlError(
      "CREDENTIALS_NOT_ALLOWED",
      "URLs containing usernames or passwords are not allowed."
    );
  }

  normalizeAndValidatePort(parsed);

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    BLOCKED_HOSTNAMES.has(host) ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    throw new UnsafeUrlError(
      "PRIVATE_NETWORK",
      "Localhost, internal, and private network URLs are blocked."
    );
  }

  const literalFamily = net.isIP(host);
  if (literalFamily === 4 || literalFamily === 6) {
    if (isForbiddenIpAddress(host)) {
      throw new UnsafeUrlError(
        "PRIVATE_NETWORK",
        "Private, loopback, and metadata IP addresses are blocked."
      );
    }
    return {
      url: parsed,
      pinnedIp: { address: host, family: literalFamily },
    };
  }

  let records: Array<{ address: string }>;
  try {
    records = await lookupFn(host);
  } catch {
    throw new UnsafeUrlError(
      "DNS_RESOLUTION_FAILED",
      `Could not resolve host ${host}.`
    );
  }

  if (!records || records.length === 0) {
    throw new UnsafeUrlError(
      "DNS_RESOLUTION_FAILED",
      `Host ${host} returned no DNS records.`
    );
  }

  let chosen: PinnedIpAddress | null = null;
  for (const rec of records) {
    const cleanAddr = rec.address.trim().replace(/^\[|\]$/g, "").split("%")[0] ?? "";
    const family = net.isIP(cleanAddr);
    if ((family !== 4 && family !== 6) || isForbiddenIpAddress(cleanAddr)) {
      throw new UnsafeUrlError(
        "PRIVATE_NETWORK",
        "This link resolves to a private or restricted network address."
      );
    }
    if (!chosen) {
      chosen = { address: cleanAddr, family };
    }
  }

  if (!chosen) {
    throw new UnsafeUrlError(
      "DNS_RESOLUTION_FAILED",
      `Host ${host} returned no valid IP addresses.`
    );
  }

  return { url: parsed, pinnedIp: chosen };
}

/**
 * Parses and SSRF-validates an external URL (syntax, protocol, port 80/443,
 * credentials, hostname, and DNS resolution).
 */
export async function validateSafeExternalUrl(
  rawUrl: string,
  lookupFn: (hostname: string) => Promise<Array<{ address: string }>> = (host) =>
    dns.lookup(host, { all: true })
): Promise<URL> {
  const { url } = await resolveAndValidateExternalUrl(rawUrl, lookupFn);
  return url;
}

export interface SafeFetchResult {
  finalUrl: string;
  status: number;
  headers: Headers;
  bodyText: string;
}

export type PinnedRequestImpl = typeof https.request;

function createPinnedLookup(pinnedIp: PinnedIpAddress): NonNullable<http.RequestOptions["lookup"]> {
  return ((_hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback;
    const wantAll = typeof options === "object" && options !== null && Boolean(options.all);
    if (wantAll) {
      (cb as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
        null,
        [{ address: pinnedIp.address, family: pinnedIp.family }]
      );
    } else {
      (cb as (err: NodeJS.ErrnoException | null, address: string, family: number) => void)(
        null,
        pinnedIp.address,
        pinnedIp.family
      );
    }
  }) as NonNullable<http.RequestOptions["lookup"]>;
}

function toHeaders(rawHeaders: http.IncomingHttpHeaders): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(rawHeaders)) {
    if (Array.isArray(value)) {
      for (const item of value) {
        headers.append(key, item);
      }
    } else if (typeof value === "string") {
      headers.set(key, value);
    }
  }
  return headers;
}

async function performPinnedNodeRequest(
  url: URL,
  pinnedIp: PinnedIpAddress,
  options: {
    method: "GET" | "HEAD";
    timeoutMs: number;
    maxBytes: number;
    requestImpl?: PinnedRequestImpl;
  }
): Promise<{ status: number; headers: Headers; bodyText: string }> {
  const isHttps = url.protocol === "https:";
  const port = url.port ? Number(url.port) : isHttps ? 443 : 80;
  const hostBare = url.hostname.replace(/^\[|\]$/g, "");
  const requestFn = options.requestImpl ?? (isHttps ? https.request : http.request);

  return await new Promise((resolve, reject) => {
    let settled = false;
    const finishErr = (err: UnsafeUrlError) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    const reqOptions: https.RequestOptions = {
      protocol: url.protocol,
      hostname: hostBare,
      port,
      path: `${url.pathname}${url.search}`,
      method: options.method,
      lookup: createPinnedLookup(pinnedIp),
      headers: {
        Host: url.host,
        "Cache-Control": "no-store",
      },
      ...(isHttps && net.isIP(hostBare) === 0 ? { servername: hostBare } : {}),
    };

    const req = requestFn(reqOptions, (res) => {
      const status = res.statusCode ?? 0;
      const headers = toHeaders(res.headers);

      if (options.method === "HEAD" || (status >= 300 && status < 400)) {
        res.resume();
        if (!settled) {
          settled = true;
          resolve({ status, headers, bodyText: "" });
        }
        return;
      }

      const chunks: Buffer[] = [];
      let total = 0;

      res.on("data", (chunk: Buffer | string) => {
        const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
        total += buf.byteLength;
        if (total > options.maxBytes) {
          req.destroy();
          res.destroy();
          finishErr(
            new UnsafeUrlError(
              "RESPONSE_TOO_LARGE",
              "Remote response exceeded maximum allowed size."
            )
          );
          return;
        }
        chunks.push(buf);
      });

      res.on("end", () => {
        if (settled) return;
        settled = true;
        resolve({
          status,
          headers,
          bodyText: Buffer.concat(chunks, total).toString("utf8"),
        });
      });

      res.on("error", () => {
        finishErr(new UnsafeUrlError("FETCH_FAILED", "Could not reach remote host."));
      });
    });

    req.setTimeout(options.timeoutMs, () => {
      req.destroy();
      finishErr(new UnsafeUrlError("FETCH_FAILED", "Remote host request timed out."));
    });

    req.on("error", () => {
      finishErr(new UnsafeUrlError("FETCH_FAILED", "Could not reach remote host."));
    });

    req.end();
  });
}

async function performCustomFetchRequest(
  url: string,
  options: {
    method: "GET" | "HEAD";
    timeoutMs: number;
    maxBytes: number;
    fetchImpl: typeof fetch;
  }
): Promise<{ status: number; headers: Headers; bodyText: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);

  try {
    const res = await options.fetchImpl(url, {
      method: options.method,
      redirect: "manual",
      signal: controller.signal,
      cache: "no-store",
    });

    if (options.method === "HEAD" || (res.status >= 300 && res.status < 400) || !res.body) {
      return { status: res.status, headers: res.headers, bodyText: "" };
    }

    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > options.maxBytes) {
          await reader.cancel();
          throw new UnsafeUrlError(
            "RESPONSE_TOO_LARGE",
            "Remote response exceeded maximum allowed size."
          );
        }
        chunks.push(value);
      }
    }

    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }

    return {
      status: res.status,
      headers: res.headers,
      bodyText: new TextDecoder().decode(merged),
    };
  } catch (err) {
    if (err instanceof UnsafeUrlError) throw err;
    throw new UnsafeUrlError("FETCH_FAILED", "Could not reach remote host.");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches an external URL while resolving DNS once per hop, validating against SSRF
 * ranges and ports 80/443, and pinning the outbound socket to the validated IP.
 */
export async function safeFetchWithSsrfGuard(
  rawUrl: string,
  options: {
    method?: "GET" | "HEAD";
    timeoutMs?: number;
    maxBytes?: number;
    maxRedirects?: number;
    lookupFn?: (hostname: string) => Promise<Array<{ address: string }>>;
    fetchImpl?: typeof fetch;
    requestImpl?: PinnedRequestImpl;
  } = {}
): Promise<SafeFetchResult> {
  const {
    method = "GET",
    timeoutMs = 5000,
    maxBytes = 256 * 1024,
    maxRedirects = 3,
    lookupFn,
    fetchImpl,
    requestImpl,
  } = options;

  let current = await resolveAndValidateExternalUrl(rawUrl, lookupFn);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const currentUrl = current.url.toString();
    const res = fetchImpl
      ? await performCustomFetchRequest(currentUrl, { method, timeoutMs, maxBytes, fetchImpl })
      : await performPinnedNodeRequest(current.url, current.pinnedIp, {
          method,
          timeoutMs,
          maxBytes,
          requestImpl,
        });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) {
        throw new UnsafeUrlError("FETCH_FAILED", "Redirect missing Location header.");
      }
      if (hop === maxRedirects) {
        throw new UnsafeUrlError("TOO_MANY_REDIRECTS", "Too many HTTP redirects.");
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      current = await resolveAndValidateExternalUrl(nextUrl, lookupFn);
      continue;
    }

    return {
      finalUrl: currentUrl,
      status: res.status,
      headers: res.headers,
      bodyText: res.bodyText,
    };
  }

  throw new UnsafeUrlError("TOO_MANY_REDIRECTS", "Too many HTTP redirects.");
}
