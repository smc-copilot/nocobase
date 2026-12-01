import {
  createHash,
  createPrivateKey,
  createPublicKey,
  randomUUID,
  sign,
  verify,
} from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';

export const MANIFEST_FIELDS = [
  'appId',
  'packageName',
  'appVersion',
  'sourceRepo',
  'sourceBranch',
  'sourceCommit',
  'buildRunId',
  'buildTimestamp',
  'nodeVersion',
  'pnpmVersion',
  'templatePackage',
  'templateVersion',
  'pluginManifest',
  'migrationManifest',
  'artifactType',
  'artifactDigest',
  'sbom',
  'buildAttestation',
];

export const CATALOG_FILENAME = 'identity-app-catalog.json';
export const SBOM_FILENAME = 'sbom.cdx.json';
export const BUNDLE_FILENAME = 'dist.tar.gz';

/** Fields covered by the attestation signature. `signature` itself is excluded. */
export const ATTESTATION_SIGNED_FIELDS = [
  'repository',
  'branch',
  'commitSha',
  'packageName',
  'appId',
  'buildVersion',
  'artifactSha256',
  'builder',
  'workflowId',
  'buildTimestamp',
  'keyId',
];

export const ATTESTATION_FIELDS = [...ATTESTATION_SIGNED_FIELDS, 'signature'];

/**
 * CI attestation context. Local builds and any process that is not GitHub
 * Actions return null so `buildAttestation` stays null.
 * @param {NodeJS.ProcessEnv} [env]
 */
export function ciBuildAttestation(env = process.env) {
  if (env.GITHUB_ACTIONS !== 'true') return null;
  const repository = env.GITHUB_REPOSITORY?.trim() ?? '';
  const commitSha = env.GITHUB_SHA?.trim() ?? '';
  if (!repository || !commitSha) return null;
  return {
    repository,
    branch: env.GITHUB_REF_NAME?.trim() || env.GITHUB_HEAD_REF?.trim() || '',
    commitSha,
    builder: env.GITHUB_ACTOR?.trim() || 'github-actions',
    workflowId:
      env.GITHUB_WORKFLOW_REF?.trim() || env.GITHUB_RUN_ID?.trim() || '',
    buildTimestamp: new Date().toISOString(),
  };
}

/**
 * @param {Record<string, unknown>} attestation
 */
export function attestationSigningText(attestation) {
  return ATTESTATION_SIGNED_FIELDS.map(
    (field) => `${field}=${attestation[field] ?? ''}`,
  ).join('\n');
}

/**
 * @param {string} value
 */
function normalizePem(value) {
  return value.replaceAll('\\n', '\n').trim();
}

/**
 * @param {Record<string, unknown>} attestation
 * @param {string} privateKeyPem
 */
export function signAttestation(attestation, privateKeyPem) {
  const key = createPrivateKey(normalizePem(privateKeyPem));
  const data = Buffer.from(attestationSigningText(attestation));
  const algorithm = key.asymmetricKeyType === 'ed25519' ? null : 'sha256';
  return sign(algorithm, data, key).toString('base64');
}

/**
 * @param {Record<string, unknown>} attestation
 * @param {string} publicKeyPem
 */
export function verifyAttestationSignature(attestation, publicKeyPem) {
  try {
    const key = createPublicKey(normalizePem(publicKeyPem));
    const data = Buffer.from(attestationSigningText(attestation));
    const algorithm = key.asymmetricKeyType === 'ed25519' ? null : 'sha256';
    const signature = Buffer.from(
      String(attestation.signature ?? ''),
      'base64',
    );
    return verify(algorithm, data, key, signature);
  } catch {
    return false;
  }
}

/**
 * Fills identity fields and signs when `APP_ARTIFACT_ATTESTATION_PRIVATE_KEY` is set.
 * @param {Record<string, unknown>} partial
 * @param {{ packageName: string, appId: string, appVersion: string, buildTimestamp: string, artifactDigest: string }} identity
 * @param {NodeJS.ProcessEnv} [env]
 */
export function completeBuildAttestation(partial, identity, env = process.env) {
  const attestation = {
    repository: partial.repository ?? '',
    branch: partial.branch ?? '',
    commitSha: partial.commitSha ?? '',
    packageName: partial.packageName ?? identity.packageName,
    appId: partial.appId ?? identity.appId,
    buildVersion: partial.buildVersion ?? identity.appVersion,
    artifactSha256: identity.artifactDigest,
    builder: partial.builder ?? '',
    workflowId: partial.workflowId ?? '',
    buildTimestamp: partial.buildTimestamp ?? identity.buildTimestamp,
    keyId:
      partial.keyId ||
      env.APP_ARTIFACT_ATTESTATION_KEY_ID?.trim() ||
      'app-artifact',
    signature: '',
  };
  const privateKey = env.APP_ARTIFACT_ATTESTATION_PRIVATE_KEY?.trim() ?? '';
  if (privateKey) {
    attestation.signature = signAttestation(attestation, privateKey);
  }
  return attestation;
}

/**
 * @param {unknown} attestation
 * @param {string} artifactDigest
 * @param {NodeJS.ProcessEnv} [env]
 * @returns {string[]}
 */
export function attestationErrors(
  attestation,
  artifactDigest,
  env = process.env,
) {
  if (attestation == null) return [];
  if (!isPlainObject(attestation)) {
    return ['buildAttestation must be an object when it is present.'];
  }
  /** @type {string[]} */
  const errors = [];
  for (const field of ATTESTATION_SIGNED_FIELDS) {
    if (
      typeof attestation[field] !== 'string' ||
      attestation[field].trim() === ''
    ) {
      errors.push(
        `buildAttestation.${field} is required when an attestation is present.`,
      );
    }
  }
  const signature =
    typeof attestation.signature === 'string'
      ? attestation.signature.trim()
      : '';
  if (
    attestation.signature != null &&
    typeof attestation.signature !== 'string'
  ) {
    errors.push('buildAttestation.signature must be a string when it is set.');
  }
  if (
    typeof attestation.artifactSha256 === 'string' &&
    attestation.artifactSha256 !== artifactDigest
  ) {
    errors.push(
      'buildAttestation.artifactSha256 does not match artifactDigest.',
    );
  }
  if (errors.length > 0) return errors;
  if (!signature) return errors;
  const publicKey = env.APP_ARTIFACT_ATTESTATION_PUBLIC_KEY?.trim() ?? '';
  if (!publicKey) {
    errors.push(
      'buildAttestation is signed but APP_ARTIFACT_ATTESTATION_PUBLIC_KEY is not set.',
    );
    return errors;
  }
  if (!verifyAttestationSignature(attestation, publicKey)) {
    errors.push(
      'buildAttestation signature does not match the trusted public key.',
    );
  }
  return errors;
}

/** Product apps gated by `pnpm app:check` when `--app` is omitted. */
export const RELEASE_GATE_APP_KEYS = [
  'identity-center',
  'enterprise-portal',
  'meeting',
];

/**
 * `--app demo` selects the catalog key `enterprise-demo`. Every other key is used as written.
 * @param {string} appKey
 */
export function normalizeRequestedAppKey(appKey) {
  if (appKey === 'demo') return 'enterprise-demo';
  return appKey;
}

/**
 * @param {string} appRoot
 * @param {string} appId
 * @param {string} version
 */
export function defaultArtifactDir(appRoot, appId, version) {
  return path.join(appRoot, 'storage', 'artifacts', appId, version);
}

const REQUIRED_STRING_FIELDS = [
  'appId',
  'packageName',
  'appVersion',
  'sourceRepo',
  'sourceBranch',
  'sourceCommit',
  'buildRunId',
  'buildTimestamp',
  'nodeVersion',
  'pnpmVersion',
  'templatePackage',
  'templateVersion',
  'artifactType',
  'artifactDigest',
  'sbom',
];

const SOURCE_BASENAME_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.ts',
  '.tsx',
  '.jsx',
  '.css',
  '.scss',
  '.map',
  '.html',
  '.json',
  '.svg',
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.wasm',
]);

const BINARY_EXTENSIONS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.ico',
  '.woff',
  '.woff2',
  '.ttf',
  '.eot',
  '.wasm',
  '.gz',
  '.br',
  '.zip',
  '.pdf',
  '.mp4',
  '.webm',
]);

const DEPENDENCY_ROOTS = new Set(['node_modules', 'vendor']);
const MAX_TEXT_SCAN_BYTES = 256 * 1024;
const SECRET_NAME_PATTERN = /password|secret|token|begin .*private key/i;
const PEM_PATTERN = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/;
const CREDENTIAL_ASSIGNMENT =
  /(?:^|[^A-Za-z0-9_])(?:password|secret|token)\s*[:=]\s*(?:(["'])([\s\S]*?)\1|([^\s#,"']+))/gi;
// The lookahead keeps a match from consuming later credential fields in a minified chunk.
const SCRIPT_CREDENTIAL_CANDIDATE =
  /(?:^|[^A-Za-z0-9_])(?=(?:password|secret|token)\s*[:=]\s*(?:(["'])([\s\S]*?)\1|([^\s#,"']+)))/gi;
const CREDENTIAL_FIELD = /^(?:password|secret|token)$/i;
const JAVASCRIPT_EXTENSION = /\.[cm]?js$/i;

// Match only the observed dependency code directories, not arbitrary secrets/ directories.
const DEPENDENCY_CODE_DIRECTORIES = [
  {
    prefix: '@nocobase/app-server/dist/secrets',
    filenames:
      /^(?:config|index|provider|service|table-store|token)\.(?:js(?:\.map)?|d\.ts\.map)$/,
    vendored: true,
  },
  {
    prefix: '@nocobase/app-cli/dist/commands/secrets',
    filenames: /^(?:rotate|status)\.(?:js(?:\.map)?|d\.ts\.map)$/,
    vendored: true,
  },
  {
    prefix: 'better-auth/dist/plugins/one-time-token',
    filenames: /^(?:client|index|utils)\.mjs$/,
    vendored: false,
  },
].map(({ prefix, ...rest }) => ({ parts: prefix.split('/'), ...rest }));
const require = createRequire(import.meta.url);
/** @type {typeof import('typescript') | null | undefined} */
let javascriptParser;

export class AppArtifactError extends Error {
  /**
   * @param {string} code
   * @param {string} message
   * @param {Record<string, unknown>} [details]
   */
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'AppArtifactError';
    this.code = code;
    this.details = details;
  }
}

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * @param {string} name
 */
export function normalizeTarPath(name) {
  return name.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '');
}

/**
 * @param {string} name
 */
export function splitTarPath(name) {
  return normalizeTarPath(name).split('/').filter(Boolean);
}

/**
 * @param {string} file
 */
export async function sha256File(file) {
  const hash = createHash('sha256');
  await new Promise((resolve, reject) => {
    const stream = createReadStream(file);
    stream.on('error', reject);
    stream.on('data', (chunk) => {
      hash.update(chunk);
    });
    stream.on('end', () => resolve(undefined));
  });
  return hash.digest('hex');
}

/**
 * @param {Buffer} buffer
 * @param {number} offset
 * @param {number} length
 */
function readCString(buffer, offset, length) {
  const slice = buffer.subarray(offset, offset + length);
  const end = slice.indexOf(0);
  return slice.subarray(0, end === -1 ? slice.length : end).toString('utf8');
}

/**
 * @param {Buffer} buffer
 * @param {number} offset
 * @param {number} length
 */
function parseOctal(buffer, offset, length) {
  const text = readCString(buffer, offset, length).trim();
  if (!text) return 0;
  const value = Number.parseInt(text, 8);
  if (!Number.isFinite(value)) {
    throw new AppArtifactError(
      'TAR_HEADER',
      `Tar header has a non-octal numeric field ${JSON.stringify(text)}.`,
    );
  }
  return value;
}

/**
 * @param {Buffer} header
 */
function headerChecksum(header) {
  let sum = 0;
  for (let index = 0; index < 512; index += 1) {
    sum += index >= 148 && index < 156 ? 32 : header[index];
  }
  return sum;
}

/**
 * @param {Buffer} buffer
 * @param {number} offset
 * @param {number} length
 * @param {number} value
 */
function writeOctal(buffer, offset, length, value) {
  const text = value
    .toString(8)
    .padStart(length - 1, '0')
    .slice(-(length - 1));
  buffer.write(text, offset, length - 1, 'ascii');
  buffer[offset + length - 1] = 0;
}

/**
 * @param {string} name
 * @param {number} size
 * @param {string} typeflag
 */
function encodeHeader(name, size, typeflag) {
  if (Buffer.byteLength(name) > 100) {
    throw new AppArtifactError(
      'TAR_NAME_TOO_LONG',
      `Tar member name exceeds 100 bytes without a pax header: ${name}`,
    );
  }
  const header = Buffer.alloc(512);
  header.write(name, 0, 'utf8');
  writeOctal(header, 100, 8, typeflag === '5' ? 0o755 : 0o644);
  writeOctal(header, 108, 8, 0);
  writeOctal(header, 116, 8, 0);
  writeOctal(header, 124, 12, size);
  writeOctal(header, 136, 12, 0);
  header.fill(0x20, 148, 156);
  header[156] = typeflag.charCodeAt(0);
  header.write('ustar', 257, 'ascii');
  header[262] = 0;
  header.write('00', 263, 'ascii');
  const checksum = headerChecksum(header).toString(8).padStart(6, '0');
  header.write(checksum, 148, 6, 'ascii');
  header[154] = 0;
  header[155] = 0x20;
  return header;
}

/**
 * @param {Buffer} content
 */
function padBlock(content) {
  const overflow = content.length % 512;
  if (overflow === 0) return content;
  return Buffer.concat([content, Buffer.alloc(512 - overflow)]);
}

/**
 * @param {string} key
 * @param {string} value
 */
function paxRecord(key, value) {
  const suffix = `${key}=${value}\n`;
  let digits = 1;
  let total = digits + 1 + Buffer.byteLength(suffix);
  while (String(total).length !== digits) {
    digits = String(total).length;
    total = digits + 1 + Buffer.byteLength(suffix);
  }
  return Buffer.from(`${total} ${suffix}`, 'utf8');
}

/**
 * @param {string} text
 */
function parsePax(text) {
  /** @type {Record<string, string>} */
  const records = {};
  const buffer = Buffer.from(text, 'utf8');
  let offset = 0;
  while (offset < buffer.length) {
    let space = offset;
    while (space < buffer.length && buffer[space] !== 0x20) space += 1;
    if (space >= buffer.length) break;
    const length = Number.parseInt(buffer.toString('utf8', offset, space), 10);
    if (!Number.isFinite(length) || length <= 0) break;
    const record = buffer.toString('utf8', offset, offset + length);
    const body = record.slice(space - offset + 1).replace(/\n$/, '');
    const separator = body.indexOf('=');
    if (separator > 0) {
      records[body.slice(0, separator)] = body.slice(separator + 1);
    }
    offset += length;
  }
  return records;
}

/**
 * @param {Record<string, string | Buffer>} files
 */
export function packTarGz(files) {
  const blocks = [];
  for (const [rawName, rawContent] of Object.entries(files)) {
    const name = normalizeTarPath(rawName);
    const content = Buffer.isBuffer(rawContent)
      ? rawContent
      : Buffer.from(rawContent);
    if (Buffer.byteLength(name) > 100) {
      const record = paxRecord('path', name);
      const paxName = `PaxHeaders/${path.posix.basename(name)}`.slice(0, 100);
      blocks.push(encodeHeader(paxName, record.length, 'x'));
      blocks.push(padBlock(record));
    }
    const headerName =
      Buffer.byteLength(name) > 100
        ? path.posix.basename(name).slice(0, 100)
        : name;
    blocks.push(encodeHeader(headerName, content.length, '0'));
    if (content.length > 0) blocks.push(padBlock(content));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}

/**
 * @param {Buffer} buffer
 */
export function readTar(buffer) {
  /** @type {ArtifactTarEntry[]} */
  const entries = [];
  let offset = 0;
  /** @type {string | undefined} */
  let nextName;
  /** @type {string | undefined} */
  let nextLink;
  /** @type {number | undefined} */
  let nextSize;
  while (offset + 512 <= buffer.length) {
    const header = buffer.subarray(offset, offset + 512);
    offset += 512;
    if (header.every((byte) => byte === 0)) break;
    const checksum = parseOctal(header, 148, 8);
    if (checksum !== headerChecksum(header)) {
      throw new AppArtifactError(
        'TAR_CHECKSUM',
        'Tar header checksum does not match its bytes.',
      );
    }
    const size = nextSize ?? parseOctal(header, 124, 12);
    nextSize = undefined;
    const typeflag = String.fromCharCode(header[156] || 0x30);
    const prefix = readCString(header, 345, 155);
    const headerName = readCString(header, 0, 100);
    const combined = prefix ? `${prefix}/${headerName}` : headerName;
    const dataEnd = offset + size;
    if (dataEnd > buffer.length) {
      throw new AppArtifactError(
        'TAR_TRUNCATED',
        `Tar member ${combined || '(unnamed)'} extends past the end of the archive.`,
      );
    }
    const data = buffer.subarray(offset, dataEnd);
    offset += Math.ceil(size / 512) * 512;
    if (typeflag === 'L' || typeflag === 'K') {
      const value = data.toString('utf8').replace(/\0.*$/s, '');
      if (typeflag === 'L') nextName = value;
      else nextLink = value;
      continue;
    }
    if (typeflag === 'x' || typeflag === 'g') {
      const records = parsePax(data.toString('utf8'));
      if (records.path) nextName = records.path;
      if (records.linkpath) nextLink = records.linkpath;
      if (records.size) nextSize = Number(records.size);
      continue;
    }
    const name = normalizeTarPath(nextName ?? combined);
    const linkTarget = nextLink ?? readCString(header, 157, 100);
    nextName = undefined;
    nextLink = undefined;
    const type =
      typeflag === '1'
        ? 'hardlink'
        : typeflag === '5'
          ? 'directory'
          : typeflag === '0' || typeflag === '\0'
            ? combined.endsWith('/')
              ? 'directory'
              : 'file'
            : 'other';
    entries.push({
      name,
      type,
      ...(type === 'hardlink' && { linkTarget }),
      size,
      content:
        type === 'file' && size <= MAX_TEXT_SCAN_BYTES
          ? Buffer.from(data)
          : Buffer.alloc(0),
    });
  }
  return entries;
}

/**
 * @param {Buffer} buffer
 */
export function readTarGz(buffer) {
  let uncompressed;
  try {
    uncompressed = gunzipSync(buffer);
  } catch (error) {
    throw new AppArtifactError(
      'TAR_GZIP',
      `dist.tar.gz is not a gzip archive: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return readTar(uncompressed);
}

/**
 * @param {string[]} parts
 */
function dependencyNameIndexes(parts) {
  const skip = new Set();
  for (let index = 0; index < parts.length; index += 1) {
    if (!DEPENDENCY_ROOTS.has(parts[index])) continue;
    const next = parts[index + 1];
    if (!next) continue;
    skip.add(index + 1);
    if (next.startsWith('@') && parts[index + 2]) skip.add(index + 2);
  }
  return skip;
}

/**
 * @param {string[]} parts
 */
function isInsideDependencyTree(parts) {
  return parts.some((segment) => DEPENDENCY_ROOTS.has(segment));
}

/**
 * @param {string} value
 */
function isPlaceholderSecret(value) {
  const trimmed = value.trim();
  if (trimmed.length < 16) return true;
  if (/\s/.test(trimmed)) return true;
  if (
    /^(?:example|changeme|placeholder|redacted|xxx+|todo|your[-_].*|change[-_]?me|process\.env\..*|\$\{[^}]+\}|<[^>]+>|undefined|null|true|false|string|number|boolean)$/i.test(
      trimmed,
    )
  ) {
    return true;
  }
  if (!/[A-Za-z]/.test(trimmed) || !/[0-9]/.test(trimmed)) return true;
  return false;
}

/**
 * @param {string} text
 */
function hasClearCredentialAssignment(text) {
  const pattern = new RegExp(CREDENTIAL_ASSIGNMENT.source, 'gi');
  for (const match of text.matchAll(pattern)) {
    const value = match[2] ?? match[3] ?? '';
    if (!isPlaceholderSecret(value)) return true;
  }
  return false;
}

/**
 * @param {string} text
 * @param {boolean} clientAsset
 */
function hasScriptCredential(text, clientAsset) {
  if (!/password|secret|token/i.test(text)) return false;
  const candidates = [...text.matchAll(SCRIPT_CREDENTIAL_CANDIDATE)].filter(
    (match) => !isPlaceholderSecret(match[2] ?? match[3] ?? ''),
  );
  if (javascriptParser === undefined) {
    try {
      javascriptParser = require('typescript');
    } catch (error) {
      if (error?.code !== 'MODULE_NOT_FOUND') throw error;
      javascriptParser = null;
    }
  }
  const ts = javascriptParser;
  // With no parser, or invalid JavaScript, don't suppress any heuristic findings.
  if (!ts) return candidates.length > 0;
  const source = ts.createSourceFile(
    'artifact.js',
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  if (source.parseDiagnostics.length > 0) return candidates.length > 0;
  const dynamicFields = new Map();
  const credentialReferences = [];
  const assignments = [];
  let hasLiteral = false;
  const fieldName = (node) =>
    ts.isIdentifier(node) || ts.isStringLiteralLike(node) ? node.text : '';
  const clearLiteral = (value) =>
    value && ts.isStringLiteralLike(value) && !isPlaceholderSecret(value.text);
  const checkLiteral = (field, value) => {
    if (!CREDENTIAL_FIELD.test(field) || !value) return;
    if (ts.isIdentifier(value)) credentialReferences.push(value);
    else if (clearLiteral(value)) hasLiteral = true;
  };
  const visit = (node) => {
    if (ts.isPropertyAssignment(node) || ts.isVariableDeclaration(node)) {
      checkLiteral(fieldName(node.name), node.initializer);
      if (
        clientAsset &&
        ts.isPropertyAssignment(node) &&
        ts.isIdentifier(node.name) &&
        node.name.text === 'password' &&
        ts.isIdentifier(node.initializer)
      ) {
        dynamicFields.set(node.name.getStart(source), {
          mode: 'state',
          value: node.initializer,
        });
      }
    } else if (ts.isBinaryExpression(node)) {
      const { left, right, operatorToken } = node;
      const field = ts.isPropertyAccessExpression(left)
        ? fieldName(left.name)
        : ts.isElementAccessExpression(left) &&
            ts.isStringLiteralLike(left.argumentExpression)
          ? left.argumentExpression.text
          : ts.isIdentifier(left)
            ? left.text
            : '';
      if (
        operatorToken.kind === ts.SyntaxKind.EqualsToken ||
        operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken
      ) {
        checkLiteral(field, right);
      }
      if (
        operatorToken.kind >= ts.SyntaxKind.FirstAssignment &&
        operatorToken.kind <= ts.SyntaxKind.LastAssignment &&
        ts.isIdentifier(left)
      ) {
        assignments.push({ left, literal: clearLiteral(right) });
      }
      if (
        clientAsset &&
        operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken &&
        ts.isPropertyAccessExpression(left) &&
        left.name.text === 'token' &&
        ts.isIdentifier(right)
      ) {
        dynamicFields.set(left.name.getStart(source), {
          mode: 'parameter',
          value: right,
        });
      }
    }
    if (!hasLiteral) ts.forEachChild(node, visit);
  };
  visit(source);
  if (hasLiteral) return true;
  if (
    candidates.some(
      (match) => !dynamicFields.has(match.index + match[0].length),
    )
  ) {
    return true;
  }
  if (credentialReferences.length === 0) return false;

  // Resolve local bindings without following imports or loading anything from the archive.
  const options = { allowJs: true, noResolve: true, noLib: true, noEmit: true };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) =>
    name === source.fileName ? source : undefined;
  host.fileExists = (name) => name === source.fileName;
  host.readFile = (name) => (name === source.fileName ? text : undefined);
  const checker = ts
    .createProgram([source.fileName], options, host)
    .getTypeChecker();
  const assignedSymbols = new Set(
    assignments.map(({ left }) => checker.getSymbolAtLocation(left)),
  );
  const literalSymbols = new Set(
    assignments
      .filter(({ literal }) => literal)
      .map(({ left }) => checker.getSymbolAtLocation(left)),
  );
  literalSymbols.delete(undefined);
  const isRuntimeInput = ({ mode, value }) => {
    const symbol = checker.getSymbolAtLocation(value);
    if (
      !symbol ||
      assignedSymbols.has(symbol) ||
      symbol.declarations?.length !== 1
    )
      return false;
    const [decl] = symbol.declarations;
    if (!ts.isBindingElement(decl) || decl.initializer || decl.dotDotDotToken)
      return false;
    const binding = decl.parent;
    const declaration = binding.parent;
    if (mode === 'parameter') {
      return (
        ts.isObjectBindingPattern(binding) &&
        ts.isParameter(declaration) &&
        !declaration.initializer
      );
    }
    if (
      !ts.isArrayBindingPattern(binding) ||
      binding.elements[0] !== decl ||
      !ts.isVariableDeclaration(declaration) ||
      !declaration.initializer ||
      !ts.isCallExpression(declaration.initializer)
    )
      return false;
    const { expression, arguments: args } = declaration.initializer;
    if (
      !ts.isPropertyAccessExpression(expression) ||
      expression.name.text !== 'useState' ||
      !ts.isIdentifier(expression.expression) ||
      args.length !== 1 ||
      !ts.isStringLiteral(args[0]) ||
      args[0].text !== ''
    )
      return false;
    return (
      checker
        .getSymbolAtLocation(expression.expression)
        ?.declarations?.some(
          (item) =>
            ts.isImportSpecifier(item) ||
            ts.isNamespaceImport(item) ||
            ts.isImportClause(item),
        ) === true
    );
  };
  const hasLiteralBinding = (node, seen = new Set()) => {
    const symbol = checker.getSymbolAtLocation(node);
    if (!symbol || seen.has(symbol)) return false;
    if (literalSymbols.has(symbol)) return true;
    seen.add(symbol);
    return (
      symbol.declarations?.some((decl) => {
        if (
          !ts.isVariableDeclaration(decl) &&
          !ts.isBindingElement(decl) &&
          !ts.isParameter(decl)
        )
          return false;
        return (
          clearLiteral(decl.initializer) ||
          (decl.initializer &&
            ts.isIdentifier(decl.initializer) &&
            hasLiteralBinding(decl.initializer, seen))
        );
      }) ?? false
    );
  };
  return (
    credentialReferences.some((node) => hasLiteralBinding(node)) ||
    candidates.some(
      (match) =>
        !isRuntimeInput(dynamicFields.get(match.index + match[0].length)),
    )
  );
}

/**
 * @typedef {{ name: string, type: string, size: number, content: Buffer, linkTarget?: string }} ArtifactTarEntry
 */

/**
 * @param {ArtifactTarEntry} entry
 */
function isScannableDependencyCodeFile(entry) {
  return (
    entry.type === 'file' &&
    entry.size <= MAX_TEXT_SCAN_BYTES &&
    entry.content.length === entry.size &&
    entry.content.length > 0 &&
    !entry.content.subarray(0, 8192).includes(0)
  );
}

/**
 * @param {ArtifactTarEntry} entry
 * @param {string[]} parts
 * @param {ReadonlySet<string>} regularFiles
 * @returns {number}
 */
function dependencyCodeDirectoryIndex(entry, parts, regularFiles) {
  if (
    parts[0] !== 'dist' ||
    !DEPENDENCY_ROOTS.has(parts[1]) ||
    parts.join('/') !== normalizeTarPath(entry.name)
  )
    return -1;
  for (const {
    parts: prefix,
    filenames,
    vendored,
  } of DEPENDENCY_CODE_DIRECTORIES) {
    if (
      (!vendored && parts[1] === 'vendor') ||
      !prefix.every((segment, index) => parts[index + 2] === segment)
    )
      continue;
    const index = prefix.length + 1;
    if (parts.length === index + 1 && entry.type === 'directory') return index;
    if (parts.length !== index + 2 || !filenames.test(parts[index + 1]))
      continue;
    if (isScannableDependencyCodeFile(entry)) return index;
    const peerRoot = parts[1] === 'vendor' ? 'node_modules' : 'vendor';
    const counterpart = ['dist', peerRoot, ...parts.slice(2)].join('/');
    if (
      entry.type === 'hardlink' &&
      vendored &&
      entry.size === 0 &&
      entry.linkTarget?.replace(/^\.\//, '') === counterpart &&
      regularFiles.has(counterpart)
    ) {
      return index;
    }
  }
  return -1;
}

/**
 * @param {string} name
 */
function isBinaryName(name) {
  return BINARY_EXTENSIONS.has(path.posix.extname(name).toLowerCase());
}

/**
 * @param {ArtifactTarEntry} entry
 * @param {ReadonlySet<string>} [regularFiles]
 * @returns {{ forbidden: string[], secrets: string[] }}
 */
export function inspectTarEntry(entry, regularFiles = new Set()) {
  const parts = splitTarPath(entry.name);
  /** @type {string[]} */
  const forbidden = [];
  /** @type {string[]} */
  const secrets = [];
  let inDependency = false;
  for (const segment of parts) {
    if (DEPENDENCY_ROOTS.has(segment)) {
      inDependency = true;
      continue;
    }
    if (inDependency) continue;
    if (segment === '.env' || segment.startsWith('.env.')) {
      forbidden.push(`${entry.name} includes ${segment}`);
    } else if (segment === 'config.yml' || segment === 'config.yaml') {
      forbidden.push(`${entry.name} includes ${segment}`);
    } else if (segment === 'storage') {
      forbidden.push(`${entry.name} includes storage/`);
    }
  }
  const skip = dependencyNameIndexes(parts);
  const dependencyCodeIndex = dependencyCodeDirectoryIndex(
    entry,
    parts,
    regularFiles,
  );
  if (dependencyCodeIndex !== -1) skip.add(dependencyCodeIndex);
  const base = parts.at(-1) ?? '';
  const allowBasename = SOURCE_BASENAME_EXTENSIONS.has(
    path.posix.extname(base).toLowerCase(),
  );
  for (let index = 0; index < parts.length; index += 1) {
    if (skip.has(index)) continue;
    if (allowBasename && index === parts.length - 1) continue;
    if (SECRET_NAME_PATTERN.test(parts[index])) {
      secrets.push(
        `${entry.name} has an unexpected path segment ${JSON.stringify(parts[index])}`,
      );
      break;
    }
  }
  if (
    entry.type === 'file' &&
    (!isInsideDependencyTree(parts) || dependencyCodeIndex !== -1) &&
    !isBinaryName(entry.name) &&
    entry.size <= MAX_TEXT_SCAN_BYTES &&
    entry.content.length > 0 &&
    !entry.content.subarray(0, 8192).includes(0)
  ) {
    const text = entry.content.toString('utf8');
    if (PEM_PATTERN.test(text)) {
      secrets.push(`${entry.name} contains a private key block`);
    } else if (
      JAVASCRIPT_EXTENSION.test(entry.name)
        ? hasScriptCredential(
            text,
            /^dist\/client\/assets\/[^/]+\.js$/.test(entry.name),
          )
        : hasClearCredentialAssignment(text)
    ) {
      secrets.push(`${entry.name} contains a credential assignment`);
    }
  }
  return { forbidden, secrets };
}

/**
 * @param {ArtifactTarEntry[]} entries
 */
export function inspectTarEntries(entries) {
  /** @type {string[]} */
  const forbidden = [];
  /** @type {string[]} */
  const secrets = [];
  const regularFiles = new Set();
  const names = new Set();
  const duplicates = new Set();
  for (const { name } of entries) {
    if (names.has(name)) duplicates.add(name);
    names.add(name);
  }
  for (const entry of entries) {
    const finding = inspectTarEntry(entry, regularFiles);
    if (isScannableDependencyCodeFile(entry) && !duplicates.has(entry.name)) {
      regularFiles.add(entry.name);
    }
    forbidden.push(...finding.forbidden);
    secrets.push(...finding.secrets);
  }
  return { forbidden, secrets };
}

/**
 * @param {Record<string, unknown>} packageJson
 */
export function pluginManifestFromPackageJson(packageJson) {
  if (!isPlainObject(packageJson)) {
    throw new AppArtifactError(
      'PLUGIN_MANIFEST_MISSING',
      'dist/package.json is missing or is not a JSON object.',
    );
  }
  if (!isPlainObject(packageJson.dependencies)) {
    throw new AppArtifactError(
      'PLUGIN_MANIFEST_MISSING',
      'dist/package.json dependencies must be an object.',
    );
  }
  /** @type {Record<string, string>} */
  const manifest = {};
  for (const name of Object.keys(packageJson.dependencies).sort()) {
    const version = packageJson.dependencies[name];
    if (typeof version !== 'string' || version.trim() === '') {
      throw new AppArtifactError(
        'PLUGIN_MANIFEST_INVALID',
        `Dependency ${name} must declare a non-empty version string.`,
        { name },
      );
    }
    manifest[name] = version;
  }
  if (Object.keys(manifest).length === 0) {
    throw new AppArtifactError(
      'PLUGIN_MANIFEST_EMPTY',
      'dist/package.json dependencies is empty.',
    );
  }
  return manifest;
}

/**
 * @param {Array<{ name: string, type: string }>} entries
 */
export function migrationManifestFromEntries(entries) {
  const files = [];
  for (const entry of entries) {
    if (entry.type !== 'file') continue;
    const name = normalizeTarPath(entry.name);
    const marker = 'dist/database/';
    if (!name.startsWith(marker)) continue;
    const relative = name.slice(marker.length);
    if (relative) files.push(relative);
  }
  files.sort();
  return { files };
}

/**
 * @param {{ packageName: string, appVersion: string, dependencies: Record<string, string>, timestamp: string }} input
 */
export function buildCycloneDx(input) {
  return {
    bomFormat: 'CycloneDX',
    specVersion: '1.5',
    serialNumber: `urn:uuid:${randomUUID()}`,
    version: 1,
    metadata: {
      timestamp: input.timestamp,
      tools: [{ name: 'scripts/build-app-artifact.mjs' }],
      component: {
        type: 'application',
        name: input.packageName,
        version: input.appVersion,
      },
    },
    components: Object.entries(input.dependencies).map(([name, version]) => ({
      type: 'library',
      name,
      version,
    })),
  };
}

/**
 * @param {Array<{ name: string, type: string, content: Buffer }>} entries
 */
function readDistPackageJson(entries) {
  const entry = entries.find(
    (candidate) =>
      candidate.type === 'file' &&
      normalizeTarPath(candidate.name) === 'dist/package.json',
  );
  if (!entry) {
    throw new AppArtifactError(
      'DIST_PACKAGE_JSON_MISSING',
      'The bundle tar has no dist/package.json.',
    );
  }
  try {
    return JSON.parse(entry.content.toString('utf8'));
  } catch (error) {
    throw new AppArtifactError(
      'DIST_PACKAGE_JSON_INVALID',
      `dist/package.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

/**
 * @param {string} destination
 * @param {string} artifactDigest
 */
async function assertNoDigestConflict(destination, artifactDigest) {
  let text;
  try {
    text = await readFile(path.join(destination, 'manifest.json'), 'utf8');
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'ENOENT') return;
    throw error;
  }
  let previous;
  try {
    previous = JSON.parse(text);
  } catch (error) {
    throw new AppArtifactError(
      'ARTIFACT_DIGEST_CONFLICT',
      `Existing manifest.json is not valid JSON: ${error instanceof Error ? error.message : String(error)}`,
      { destination },
    );
  }
  if (
    isPlainObject(previous) &&
    typeof previous.artifactDigest === 'string' &&
    previous.artifactDigest !== artifactDigest
  ) {
    throw new AppArtifactError(
      'ARTIFACT_DIGEST_CONFLICT',
      `Refusing to replace ${destination} because the existing artifactDigest does not match this bundle.`,
      {
        destination,
        existing: previous.artifactDigest,
        next: artifactDigest,
      },
    );
  }
}

/**
 * @param {Record<string, unknown>} manifest
 * @returns {string[]}
 */
export function manifestShapeErrors(manifest) {
  /** @type {string[]} */
  const errors = [];
  if (!isPlainObject(manifest)) {
    return ['manifest.json must be a JSON object.'];
  }
  const actual = Object.keys(manifest);
  const missing = MANIFEST_FIELDS.filter((field) => !actual.includes(field));
  const extra = actual.filter((field) => !MANIFEST_FIELDS.includes(field));
  if (missing.length > 0) {
    errors.push(`manifest.json is missing ${missing.join(', ')}.`);
  }
  if (extra.length > 0) {
    errors.push(`manifest.json has unexpected fields ${extra.join(', ')}.`);
  }
  for (const field of REQUIRED_STRING_FIELDS) {
    if (typeof manifest[field] !== 'string' || manifest[field].trim() === '') {
      errors.push(`${field} must be a non-empty string.`);
    }
  }
  if (
    typeof manifest.sourceCommit === 'string' &&
    !/^[0-9a-f]{40}$/.test(manifest.sourceCommit)
  ) {
    errors.push('sourceCommit must be 40 lowercase hex characters.');
  }
  if (
    typeof manifest.buildTimestamp === 'string' &&
    Number.isNaN(Date.parse(manifest.buildTimestamp))
  ) {
    errors.push('buildTimestamp must be an ISO-8601 timestamp.');
  }
  if (
    typeof manifest.nodeVersion === 'string' &&
    !manifest.nodeVersion.startsWith('v')
  ) {
    errors.push('nodeVersion must be the Node process.version string.');
  }
  if (manifest.artifactType !== 'bundle') {
    errors.push('artifactType must be "bundle".');
  }
  if (
    typeof manifest.artifactDigest === 'string' &&
    !/^sha256:[a-f0-9]{64}$/.test(manifest.artifactDigest)
  ) {
    errors.push('artifactDigest must be sha256:<64 lowercase hex characters>.');
  }
  if (
    typeof manifest.sbom === 'string' &&
    (path.isAbsolute(manifest.sbom) ||
      manifest.sbom.split('/').includes('..') ||
      manifest.sbom.includes('\\'))
  ) {
    errors.push('sbom must be a relative path inside the artifact directory.');
  }
  if (!isPlainObject(manifest.pluginManifest)) {
    errors.push(
      'pluginManifest must be an object of package names to versions.',
    );
  } else if (Object.keys(manifest.pluginManifest).length === 0) {
    errors.push('pluginManifest must list at least one direct dependency.');
  } else {
    for (const [name, version] of Object.entries(manifest.pluginManifest)) {
      if (typeof version !== 'string' || version.trim() === '') {
        errors.push(
          `pluginManifest.${name} must be a non-empty version string.`,
        );
      }
    }
  }
  if (
    !isPlainObject(manifest.migrationManifest) ||
    !Array.isArray(manifest.migrationManifest.files)
  ) {
    errors.push('migrationManifest must be an object with a files array.');
  } else {
    for (const file of manifest.migrationManifest.files) {
      if (
        typeof file !== 'string' ||
        file.trim() === '' ||
        file.includes('..')
      ) {
        errors.push('migrationManifest.files entries must be relative paths.');
        break;
      }
    }
  }
  if (
    manifest.buildAttestation !== null &&
    !isPlainObject(manifest.buildAttestation)
  ) {
    errors.push(
      'buildAttestation must be null for a local build, or an object when Phase 2 CI fills it.',
    );
  }
  return errors;
}

/**
 * @param {{
 *   tarPath: string,
 *   destination: string,
 *   appId: string,
 *   packageName: string,
 *   appVersion: string,
 *   sourceRepo: string,
 *   sourceBranch: string,
 *   sourceCommit: string,
 *   buildRunId: string,
 *   buildTimestamp: string,
 *   nodeVersion: string,
 *   pnpmVersion: string,
 *   templatePackage: string,
 *   templateVersion: string,
 *   catalog: Record<string, unknown>,
 *   buildAttestation?: null | Record<string, unknown>,
 * }} input
 */
export async function publishBundleArtifact(input) {
  const digestHex = await sha256File(input.tarPath);
  const artifactDigest = `sha256:${digestHex}`;
  await assertNoDigestConflict(input.destination, artifactDigest);
  await mkdir(input.destination, { recursive: true });
  const bundlePath = path.join(input.destination, BUNDLE_FILENAME);
  await copyFile(input.tarPath, bundlePath);
  const entries = readTarGz(await readFile(bundlePath));
  const packageJson = readDistPackageJson(entries);
  if (packageJson.name !== input.packageName) {
    throw new AppArtifactError(
      'PACKAGE_NAME_MISMATCH',
      `dist/package.json name is ${JSON.stringify(packageJson.name)} but the catalog package is ${JSON.stringify(input.packageName)}.`,
    );
  }
  if (packageJson.version !== input.appVersion) {
    throw new AppArtifactError(
      'APP_VERSION_MISMATCH',
      `dist/package.json version is ${JSON.stringify(packageJson.version)} but the app package version is ${JSON.stringify(input.appVersion)}.`,
    );
  }
  const pluginManifest = pluginManifestFromPackageJson(packageJson);
  const migrationManifest = migrationManifestFromEntries(entries);
  const sbom = buildCycloneDx({
    packageName: input.packageName,
    appVersion: input.appVersion,
    dependencies: pluginManifest,
    timestamp: input.buildTimestamp,
  });
  await writeFile(
    path.join(input.destination, SBOM_FILENAME),
    `${JSON.stringify(sbom, null, 2)}\n`,
    'utf8',
  );
  await writeFile(
    path.join(input.destination, CATALOG_FILENAME),
    `${JSON.stringify(input.catalog, null, 2)}\n`,
    'utf8',
  );
  /** @type {Record<string, unknown>} */
  const manifest = {
    appId: input.appId,
    packageName: input.packageName,
    appVersion: input.appVersion,
    sourceRepo: input.sourceRepo,
    sourceBranch: input.sourceBranch,
    sourceCommit: input.sourceCommit,
    buildRunId: input.buildRunId,
    buildTimestamp: input.buildTimestamp,
    nodeVersion: input.nodeVersion,
    pnpmVersion: input.pnpmVersion,
    templatePackage: input.templatePackage,
    templateVersion: input.templateVersion,
    pluginManifest,
    migrationManifest,
    artifactType: 'bundle',
    artifactDigest,
    sbom: SBOM_FILENAME,
    buildAttestation:
      input.buildAttestation && isPlainObject(input.buildAttestation)
        ? completeBuildAttestation(input.buildAttestation, {
            packageName: input.packageName,
            appId: input.appId,
            appVersion: input.appVersion,
            buildTimestamp: input.buildTimestamp,
            artifactDigest,
          })
        : (input.buildAttestation ?? null),
  };
  const shapeErrors = manifestShapeErrors(manifest);
  if (shapeErrors.length > 0) {
    throw new AppArtifactError('MANIFEST_INVALID', shapeErrors.join(' '), {
      errors: shapeErrors,
    });
  }
  await writeFile(
    path.join(input.destination, 'manifest.json'),
    `${JSON.stringify(manifest, null, 2)}\n`,
    'utf8',
  );
  return { artifactDir: input.destination, artifactDigest, manifest };
}

/**
 * @param {string} artifactDir
 * @returns {Promise<string[]>}
 */
export async function verifyArtifactDirectory(artifactDir) {
  /** @type {string[]} */
  const errors = [];
  const manifestPath = path.join(artifactDir, 'manifest.json');
  let manifest;
  try {
    manifest = JSON.parse(await readFile(manifestPath, 'utf8'));
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (code === 'ENOENT') {
      return [`manifest.json is missing from ${artifactDir}.`];
    }
    return [
      `manifest.json could not be read: ${error instanceof Error ? error.message : String(error)}`,
    ];
  }
  errors.push(...manifestShapeErrors(manifest));
  if (!isPlainObject(manifest)) return errors;
  errors.push(
    ...attestationErrors(
      manifest.buildAttestation,
      typeof manifest.artifactDigest === 'string'
        ? manifest.artifactDigest
        : '',
    ),
  );

  const bundlePath = path.join(artifactDir, BUNDLE_FILENAME);
  let digestHex;
  try {
    digestHex = await sha256File(bundlePath);
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    errors.push(
      code === 'ENOENT'
        ? 'dist.tar.gz is missing from the artifact directory.'
        : `dist.tar.gz could not be hashed: ${error instanceof Error ? error.message : String(error)}`,
    );
    return errors;
  }
  if (
    typeof manifest.artifactDigest === 'string' &&
    manifest.artifactDigest !== `sha256:${digestHex}`
  ) {
    errors.push('artifactDigest does not match the SHA-256 of dist.tar.gz.');
  }

  if (typeof manifest.sbom === 'string' && !path.isAbsolute(manifest.sbom)) {
    const sbomPath = path.join(artifactDir, manifest.sbom);
    try {
      const sbom = JSON.parse(await readFile(sbomPath, 'utf8'));
      if (
        !isPlainObject(sbom) ||
        sbom.bomFormat !== 'CycloneDX' ||
        typeof sbom.specVersion !== 'string' ||
        !Array.isArray(sbom.components)
      ) {
        errors.push(`${manifest.sbom} is not a CycloneDX JSON document.`);
      }
    } catch (error) {
      const code = /** @type {NodeJS.ErrnoException} */ (error).code;
      errors.push(
        code === 'ENOENT'
          ? `${manifest.sbom} is missing from the artifact directory.`
          : `${manifest.sbom} could not be read: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  try {
    const catalog = JSON.parse(
      await readFile(path.join(artifactDir, CATALOG_FILENAME), 'utf8'),
    );
    if (!isPlainObject(catalog) || !Array.isArray(catalog.apps)) {
      errors.push(`${CATALOG_FILENAME} must contain an apps array.`);
    } else if (
      typeof manifest.appId === 'string' &&
      !catalog.apps.some(
        (app) => isPlainObject(app) && app.appId === manifest.appId,
      )
    ) {
      errors.push(
        `${CATALOG_FILENAME} does not contain appId ${JSON.stringify(manifest.appId)}.`,
      );
    }
    if (
      typeof manifest.sourceCommit === 'string' &&
      catalog.sourceCommit !== manifest.sourceCommit
    ) {
      errors.push(
        `${CATALOG_FILENAME} sourceCommit does not match the manifest.`,
      );
    }
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    errors.push(
      code === 'ENOENT'
        ? `${CATALOG_FILENAME} is missing from the artifact directory.`
        : `${CATALOG_FILENAME} could not be read: ${error instanceof Error ? error.message : String(error)}`,
    );
  }

  try {
    const entries = readTarGz(await readFile(bundlePath));
    const findings = inspectTarEntries(entries);
    for (const finding of findings.forbidden) {
      errors.push(`Forbidden archive member: ${finding}`);
    }
    for (const finding of findings.secrets) {
      errors.push(`Secret scan: ${finding}`);
    }
    if (isPlainObject(manifest.pluginManifest)) {
      try {
        const packageJson = readDistPackageJson(entries);
        const derived = pluginManifestFromPackageJson(packageJson);
        if (
          JSON.stringify(derived) !== JSON.stringify(manifest.pluginManifest)
        ) {
          errors.push(
            'pluginManifest does not match dist/package.json dependencies.',
          );
        }
      } catch (error) {
        errors.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (isPlainObject(manifest.migrationManifest)) {
      const derived = migrationManifestFromEntries(entries);
      if (
        JSON.stringify(derived) !== JSON.stringify(manifest.migrationManifest)
      ) {
        errors.push(
          'migrationManifest does not match the dist/database listing.',
        );
      }
    }
  } catch (error) {
    errors.push(error instanceof Error ? error.message : String(error));
  }
  return errors;
}
