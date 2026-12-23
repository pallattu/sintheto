import { lookup as dnsLookup } from 'node:dns/promises';
import { isIP } from 'node:net';

const loopbackNames = new Set(['127.0.0.1', 'localhost', '::1']);
const defaultMaxBytes = 64 * 1024;
const defaultTimeoutMs = 15_000;

function stripBrackets(hostname) {
  const lower = String(hostname ?? '').toLowerCase();
  if (lower.startsWith('[') && lower.endsWith(']')) return lower.slice(1, -1);
  return lower;
}

function parseIpv4(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    value = ((value << 8) | n) >>> 0;
  }
  return value;
}

function isBlockedIpv4(ip, allowLoopback) {
  const num = parseIpv4(ip);
  if (num === null) return true;
  const inCidr = (baseIp, bits) => {
    const base = parseIpv4(baseIp);
    const mask = bits === 0 ? 0 : (~((1 << (32 - bits)) - 1)) >>> 0;
    return (num & mask) === (base & mask);
  };
  if (inCidr('127.0.0.0', 8)) return !allowLoopback;
  return (
    inCidr('0.0.0.0', 8) ||
    inCidr('10.0.0.0', 8) ||
    inCidr('100.64.0.0', 10) ||
    inCidr('169.254.0.0', 16) ||
    inCidr('172.16.0.0', 12) ||
    inCidr('192.0.0.0', 24) ||
    inCidr('192.168.0.0', 16) ||
    inCidr('198.18.0.0', 15) ||
    inCidr('224.0.0.0', 4) ||
    inCidr('240.0.0.0', 4) ||
    ip === '255.255.255.255'
  );
}

function expandIpv6(rawIp) {
  const ip = rawIp.split('%')[0].toLowerCase();
  const lastColon = ip.lastIndexOf(':');
  let work = ip;
  if (ip.includes('.')) {
    const tail = ip.slice(lastColon + 1);
    const ipv4 = parseIpv4(tail);
    if (ipv4 === null) return null;
    const high = ((ipv4 >>> 16) & 0xffff).toString(16);
    const low = (ipv4 & 0xffff).toString(16);
    work = ip.slice(0, lastColon + 1) + high + ':' + low;
  }
  const halves = work.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 2 ? missing < 1 : missing !== 0) return null;
  const groups = [...left, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...right];
  if (groups.length !== 8) return null;
  const nums = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    nums.push(parseInt(group, 16));
  }
  return nums;
}

export function isBlockedIp(rawIp, { allowLoopback = false } = {}) {
  const cleaned = stripBrackets(rawIp).split('%')[0];
  const version = isIP(cleaned);
  if (version === 4) return isBlockedIpv4(cleaned, allowLoopback);
  if (version !== 6) return true;

  const groups = expandIpv6(cleaned);
  if (!groups) return true;
  const allZeroExceptLast = groups.slice(0, 7).every(g => g === 0);
  if (allZeroExceptLast && groups[7] === 0) return true; // ::
  if (allZeroExceptLast && groups[7] === 1) return !allowLoopback; // ::1

  // IPv4-mapped IPv6 ::ffff:0:0/96
  const isMappedV4 = groups.slice(0, 5).every(g => g === 0) && groups[5] === 0xffff;
  if (isMappedV4) {
    const ipv4 = [
      (groups[6] >>> 8) & 0xff,
      groups[6] & 0xff,
      (groups[7] >>> 8) & 0xff,
      groups[7] & 0xff
    ].join('.');
    return isBlockedIpv4(ipv4, allowLoopback);
  }

  const first = groups[0];
  if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((first & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  return false;
}

export function assertSafeOutboundUrl(rawUrl, {
  allowLoopback = false,
  allowedHosts = null,
  allowQuery = false,
  label = 'Outbound URL'
} = {}) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) {
    throw new Error(label + ' is required.');
  }
  let parsed;
  try { parsed = new URL(rawUrl.trim()); }
  catch { throw new Error('Enter a valid ' + label + '.'); }
  if (parsed.username || parsed.password) {
    throw new Error('Do not embed credentials in the ' + label + '.');
  }
  if (!allowQuery && (parsed.search || parsed.hash)) {
    throw new Error('The ' + label + ' must not include a query string or fragment.');
  }

  const host = stripBrackets(parsed.hostname);
  const ipVersion = isIP(host);
  const isLoopbackHost = loopbackNames.has(host) || (ipVersion !== 0 && !isBlockedIp(host, { allowLoopback: true }) && isBlockedIp(host, { allowLoopback: false }));

  if (parsed.protocol === 'http:') {
    if (!(allowLoopback && isLoopbackHost)) {
      throw new Error(label + ' must use https:// (http:// is allowed only on loopback hosts when enabled).');
    }
  } else if (parsed.protocol !== 'https:') {
    throw new Error(label + ' must use https://.');
  }

  if (allowedHosts !== null) {
    const allowSet = allowedHosts instanceof Set
      ? new Set([...allowedHosts].map(entry => stripBrackets(entry)))
      : new Set([...(Array.isArray(allowedHosts) ? allowedHosts : [])].map(entry => stripBrackets(entry)));
    if (!allowSet.has(host)) {
      throw new Error(label + ' host "' + host + '" is not in the configured allowlist.');
    }
  }

  if (ipVersion !== 0 && isBlockedIp(host, { allowLoopback })) {
    throw new Error(label + ' cannot target a private, link-local, loopback, or reserved IP address.');
  }

  return parsed;
}

export async function resolveSafeAddresses(hostname, { allowLoopback = false, lookup = dnsLookup } = {}) {
  const host = stripBrackets(hostname);
  if (isIP(host) !== 0) {
    if (isBlockedIp(host, { allowLoopback })) {
      throw new Error('Outbound request cannot target a private, link-local, loopback, or reserved IP address.');
    }
    return [{ address: host, family: isIP(host) }];
  }
  const results = await lookup(host, { all: true, verbatim: true });
  const records = Array.isArray(results) ? results : [results];
  if (!records.length) {
    throw new Error('Outbound hostname did not resolve to any IP address.');
  }
  for (const record of records) {
    if (!record?.address || isBlockedIp(record.address, { allowLoopback })) {
      throw new Error('Outbound hostname resolved to a blocked private, link-local, loopback, or reserved IP address.');
    }
  }
  return records;
}

export async function readBoundedResponse(response, { maxBytes = defaultMaxBytes, expectJson = false } = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new RangeError('maxBytes must be a positive integer.');
  }
  const lengthHeader = response.headers?.get?.('content-length');
  if (lengthHeader !== null && lengthHeader !== undefined) {
    if (/^\d+$/.test(lengthHeader) && Number(lengthHeader) > maxBytes) {
      if (response.body) void response.body.cancel().catch(() => {});
      throw new Error('Response exceeded the ' + maxBytes + ' byte limit.');
    }
  }
  if (!response.body) {
    return expectJson ? null : Buffer.alloc(0);
  }
  const reader = response.body.getReader();
  const chunks = [];
  let bytes = 0;
  let finished = false;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) { finished = true; break; }
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        throw new Error('Response exceeded the ' + maxBytes + ' byte limit.');
      }
      chunks.push(Buffer.from(value));
    }
    const buf = Buffer.concat(chunks, bytes);
    if (!expectJson) return buf;
    const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
    return JSON.parse(text);
  } finally {
    if (!finished) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

export async function safeFetch(rawUrl, {
  method = 'GET',
  headers = undefined,
  body = undefined,
  signal = undefined,
  timeoutMs = defaultTimeoutMs,
  maxBytes = defaultMaxBytes,
  allowLoopback = false,
  allowedHosts = null,
  allowQuery = true,
  lookup = dnsLookup,
  fetchImpl = fetch
} = {}) {
  const parsed = assertSafeOutboundUrl(rawUrl, {
    allowLoopback,
    allowedHosts,
    allowQuery,
    label: 'Outbound URL'
  });
  const host = stripBrackets(parsed.hostname);
  if (!(allowLoopback && loopbackNames.has(host))) {
    await resolveSafeAddresses(host, { allowLoopback, lookup });
  }
  const deadline = AbortSignal.timeout(timeoutMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  const response = await fetchImpl(parsed.toString(), {
    method,
    headers,
    body,
    redirect: 'error',
    signal: combined
  });
  if (response.status >= 300 && response.status < 400) {
    if (response.body) void response.body.cancel().catch(() => {});
    throw new Error('Outbound request refused HTTP redirect (status ' + response.status + ').');
  }
  const declaredLength = response.headers?.get?.('content-length');
  if (Number.isSafeInteger(maxBytes) && maxBytes > 0 && declaredLength !== null && declaredLength !== undefined &&
      /^\d+$/.test(declaredLength) && Number(declaredLength) > maxBytes) {
    if (response.body) void response.body.cancel().catch(() => {});
    throw new Error('Response exceeded the ' + maxBytes + ' byte limit.');
  }
  return response;
}
