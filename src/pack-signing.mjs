import { createHash, createPublicKey, sign, verify } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join, posix, relative, resolve, sep } from 'node:path';
import { fingerprint } from './fingerprint.mjs';
import { fail, text } from './validation.mjs';

const treeFormat = 'sintheto-pack-tree/1';
const signatureFormat = 'sintheto-pack-signature/1';
const signatureFileName = 'pack.sig.json';

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function lookupTrustedKey(trustedPublicKeys, keyId) {
  if (!trustedPublicKeys || typeof keyId !== 'string' || !keyId) return null;
  if (trustedPublicKeys instanceof Map) return trustedPublicKeys.get(keyId) ?? null;
  if (typeof trustedPublicKeys === 'object' && Object.hasOwn(trustedPublicKeys, keyId)) {
    return trustedPublicKeys[keyId];
  }
  return null;
}

function toPublicKeyObject(rawKey) {
  if (!rawKey) return null;
  if (typeof rawKey === 'string' || Buffer.isBuffer(rawKey)) {
    return createPublicKey(rawKey);
  }
  return rawKey;
}

function walkPackFiles(rootDir, currentDir, entries) {
  const names = readdirSync(currentDir).sort((a, b) => a.localeCompare(b));
  for (const name of names) {
    if (name.endsWith('.tmp') && name.startsWith('.')) continue;
    const fullPath = join(currentDir, name);
    const relOs = relative(rootDir, fullPath);
    const relPosix = relOs.split(sep).join(posix.sep);
    if (relPosix === signatureFileName) continue;
    const info = lstatSync(fullPath);
    if (info.isSymbolicLink()) {
      fail('Pack directory cannot contain symbolic links: ' + relPosix);
    }
    if (info.isDirectory()) {
      walkPackFiles(rootDir, fullPath, entries);
    } else if (info.isFile()) {
      const content = readFileSync(fullPath);
      entries.push(Object.freeze({
        path: relPosix,
        sha256: sha256Hex(content),
        bytes: content.byteLength
      }));
    } else {
      fail('Pack directory contains unsupported non-regular entry: ' + relPosix);
    }
  }
}

export function computePackTreeDigest(packDir) {
  if (typeof packDir !== 'string' || !packDir.trim()) {
    throw new TypeError('computePackTreeDigest requires a pack directory path.');
  }
  const resolved = resolve(packDir);
  const info = lstatSync(resolved);
  if (info.isSymbolicLink() || !info.isDirectory()) {
    fail('Pack path must be a real directory, not a symbolic link.');
  }
  const canonicalRoot = realpathSync(resolved);
  const files = [];
  walkPackFiles(canonicalRoot, canonicalRoot, files);
  files.sort((a, b) => a.path.localeCompare(b.path));
  const digest = fingerprint({ format: treeFormat, files });
  return Object.freeze({
    format: treeFormat,
    digest,
    files: Object.freeze(files)
  });
}

export function signPack(packDir, {
  keyId,
  privateKey,
  signer = 'publisher',
  writeFile: shouldWrite = false,
  now = () => Date.now()
} = {}) {
  text(keyId, 'pack signing keyId', 64);
  text(signer, 'pack signer', 120);
  if (!privateKey) throw new TypeError('signPack requires an Ed25519 privateKey.');
  const tree = computePackTreeDigest(packDir);
  const payload = {
    format: signatureFormat,
    keyId,
    signer: signer.trim(),
    signedAt: new Date(now()).toISOString(),
    treeDigest: tree.digest,
    files: tree.files
  };
  const signatureBytes = sign(null, Buffer.from(JSON.stringify(payload), 'utf8'), privateKey);
  const envelope = Object.freeze({
    ...payload,
    signature: signatureBytes.toString('base64')
  });
  if (shouldWrite) {
    const outPath = join(realpathSync(resolve(packDir)), signatureFileName);
    writeFileSync(outPath, JSON.stringify(envelope, null, 2) + '\n', { mode: 0o644 });
  }
  return envelope;
}

export function verifyPackSignature(packDir, { trustedPublicKeys, signature = null } = {}) {
  if (!trustedPublicKeys) {
    return Object.freeze({ ok: false, keyId: null, treeDigest: null, reason: 'No trustedPublicKeys configured.' });
  }
  let tree;
  try {
    tree = computePackTreeDigest(packDir);
  } catch (error) {
    return Object.freeze({ ok: false, keyId: null, treeDigest: null, reason: error.message });
  }
  let envelope = signature;
  if (!envelope) {
    const canonicalRoot = realpathSync(resolve(packDir));
    const sigPath = join(canonicalRoot, signatureFileName);
    if (!existsSync(sigPath)) {
      return Object.freeze({ ok: false, keyId: null, treeDigest: tree.digest, reason: 'Missing pack.sig.json signature file.' });
    }
    const info = lstatSync(sigPath);
    if (info.isSymbolicLink() || !info.isFile()) {
      return Object.freeze({ ok: false, keyId: null, treeDigest: tree.digest, reason: 'pack.sig.json must be a regular file.' });
    }
    try {
      envelope = JSON.parse(readFileSync(sigPath, 'utf8'));
    } catch {
      return Object.freeze({ ok: false, keyId: null, treeDigest: tree.digest, reason: 'Invalid JSON in pack.sig.json.' });
    }
  }
  if (!envelope || envelope.format !== signatureFormat || typeof envelope.signature !== 'string') {
    return Object.freeze({ ok: false, keyId: null, treeDigest: tree.digest, reason: 'Malformed pack signature envelope.' });
  }
  const rawKey = lookupTrustedKey(trustedPublicKeys, envelope.keyId);
  if (!rawKey) {
    return Object.freeze({ ok: false, keyId: envelope.keyId ?? null, treeDigest: tree.digest, reason: 'Untrusted pack signing keyId: ' + String(envelope.keyId ?? '') });
  }
  let keyObj;
  try {
    keyObj = toPublicKeyObject(rawKey);
  } catch {
    return Object.freeze({ ok: false, keyId: envelope.keyId, treeDigest: tree.digest, reason: 'Invalid public key for keyId: ' + envelope.keyId });
  }
  const { signature: sigB64, ...payload } = envelope;
  let valid = false;
  try {
    valid = verify(null, Buffer.from(JSON.stringify(payload), 'utf8'), keyObj, Buffer.from(sigB64, 'base64'));
  } catch {
    valid = false;
  }
  if (!valid) {
    return Object.freeze({ ok: false, keyId: envelope.keyId, treeDigest: tree.digest, reason: 'Ed25519 pack signature verification failed.' });
  }
  if (payload.treeDigest !== tree.digest) {
    return Object.freeze({ ok: false, keyId: envelope.keyId, treeDigest: tree.digest, reason: 'Pack content digest does not match signed treeDigest.' });
  }
  return Object.freeze({ ok: true, keyId: envelope.keyId, treeDigest: tree.digest, reason: '' });
}
