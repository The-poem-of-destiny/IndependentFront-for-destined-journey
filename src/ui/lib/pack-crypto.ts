import Dexie from 'dexie';
import { gunzipSync } from 'fflate';
import { validatePackOrThrow } from '@engine/content/content-source';
import type { ContentPack } from '@engine/types/types-content';
import type {
  DiscordAuthSession,
  EncryptedPackEnvelope,
  PackKeyLease,
} from '@engine/types/types-pack-auth';
import { getOfficialPackSigningPublicKeyB64, isStrictPackVerificationEnabled } from './pack-policy';

export class PackCryptoError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface EnvelopePreVerifyOptions {
  strict?: boolean;
  publicKeyB64?: string;
}

const utf8 = new TextEncoder();
const publicKeyCache = new Map<string, Promise<CryptoKey>>();
/** 运行时通过私有 WeakMap 持有不可导出的 HKDF CryptoKey。 */
const leaseKeyVault = new WeakMap<PackKeyLease, Promise<CryptoKey>>();

/**
 * 将服务端下发的租约封装为脱敏只读句柄：
 * - 返回对象上的 `distributedKeyB64` 置空，避免裸密钥落入响应式状态或 localStorage；
 * - 原始密钥字节立即导入为不可导出（extractable: false）HKDF CryptoKey 并清零临时缓冲区。
 */
export function sealPackKeyLease(lease: PackKeyLease): PackKeyLease {
  if (leaseKeyVault.has(lease)) return lease;
  const rawB64 = lease.distributedKeyB64;
  const sanitized: PackKeyLease = Object.freeze({
    packId: lease.packId,
    packVersion: lease.packVersion,
    boundUserId: lease.boundUserId,
    issuedAt: lease.issuedAt,
    expiresAt: lease.expiresAt,
    distributedKeyB64: '',
  });
  if (typeof rawB64 === 'string' && rawB64.length > 0) {
    try {
      const rawBytes = bytes(rawB64, 32);
      const pending = crypto.subtle
        .importKey('raw', rawBytes, 'HKDF', false, ['deriveKey'])
        .finally(() => {
          rawBytes.fill(0);
        });
      pending.catch(() => undefined);
      leaseKeyVault.set(sanitized, pending);
    } catch {
      // 格式非法时不写入密钥库，后续解密会按失败拒绝
    }
  }
  return sanitized;
}

// 独立于游戏数据和备份。仅使用浏览器结构化克隆保存不可导出的 CryptoKey，
// 不支持此能力时仍允许本次在线解锁。指针同步撤销，避免退出与异步写入竞态。
const leaseDb = new Dexie('pod-if-offline-lease');
leaseDb.version(1).stores({ leases: 'id' });
const leases = leaseDb.table<
  { id: string; serverUrl: string; lease: PackKeyLease; key: CryptoKey },
  string
>('leases');
export const LEASE_POINTER = 'poem_offline_lease_id';
let cacheRevision = 0;

export async function cacheOfflineLease(
  lease: PackKeyLease | null,
  session: DiscordAuthSession | null,
): Promise<void> {
  try {
    const revision = ++cacheRevision;
    const previous = localStorage.getItem(LEASE_POINTER);
    const pending = lease && leaseKeyVault.get(lease);
    if (!lease || !pending || !session?.access.eligible || session.user.id !== lease.boundUserId) {
      localStorage.removeItem(LEASE_POINTER);
      if (previous) await leases.delete(previous);
      return;
    }
    const id = crypto.randomUUID();
    const key = await pending;
    const stillCurrent = () =>
      revision === cacheRevision &&
      localStorage.getItem(LEASE_POINTER) === previous &&
      leaseKeyVault.has(lease);
    if (!stillCurrent()) return;
    await leases.put({ id, serverUrl: session.serverUrl, lease, key });
    // 写库完成后一次性替换指针，续期不产生中间的“退出”事件。
    try {
      if (!stillCurrent()) return;
      localStorage.setItem(LEASE_POINTER, id);
    } finally {
      if (localStorage.getItem(LEASE_POINTER) !== id) await leases.delete(id);
    }
    if (previous) await leases.delete(previous);
  } catch {
    // 禁用存储、配额耗尽或无法克隆密钥时，下次启动走联网续期。
  }
}

export async function readOfflineLease(
  envelope: EncryptedPackEnvelope | undefined,
  session: DiscordAuthSession | null,
  now: number,
): Promise<PackKeyLease | null> {
  try {
    const id = localStorage.getItem(LEASE_POINTER);
    if (!id || !session?.access.eligible || now >= session.expiresAt) return null;
    const row = await leases.get(id);
    if (!row || row.serverUrl !== session.serverUrl || localStorage.getItem(LEASE_POINTER) !== id)
      return null;
    if (row.lease.boundUserId !== session.user.id || now >= row.lease.expiresAt) return null;
    // 跨标签页续期的最新信封由内容仓在读取后核对，启动路径可以直接核对。
    if (envelope) verifyEnvelopeBinding(envelope, row.lease, session, now);
    const { key, lease } = row;
    if (
      key.extractable !== false ||
      key.algorithm.name !== 'HKDF' ||
      !key.usages.includes('deriveKey') ||
      lease.distributedKeyB64 !== ''
    )
      return null;
    const handle = sealPackKeyLease(lease);
    leaseKeyVault.set(handle, Promise.resolve(key));
    return handle;
  } catch {
    return null;
  }
}

/** 立即撤销租约句柄对应的内存 CryptoKey 引用。 */
export function revokePackKeyLease(lease: PackKeyLease | null): void {
  if (lease) leaseKeyVault.delete(lease);
}

function bytes(value: string, length?: number): Uint8Array<ArrayBuffer> {
  if (
    typeof value !== 'string' ||
    value.length > 128 * 1024 * 1024 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z0-9+/]*={0,2}$/.test(value)
  )
    throw new Error('Invalid Base64');
  // 含背景素材的密文可达数十 MiB，直接写入定长缓冲区，避免为每个字节生成迭代器中间元素。
  const decoded = atob(value);
  const result = new Uint8Array(decoded.length);
  for (let i = 0; i < decoded.length; i++) result[i] = decoded.charCodeAt(i);
  if (length !== undefined && result.length !== length) throw new Error('Invalid key/nonce size');
  return result;
}

function sha256HexFromBuffer(buffer: ArrayBuffer): string {
  return [...new Uint8Array(buffer)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function constantTimeEqualAscii(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const maxLen = Math.max(a.length, b.length);
  for (let i = 0; i < maxLen; i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function formatPackBodySignaturePayload(fields: {
  packId: string;
  packVersion: string;
  boundUserId: string;
  bodyNonceB64: string;
  ciphertextSha256: string;
  plainSha256: string;
}): string {
  return `dps-pack-body-sig-v1|${fields.packId}|${fields.packVersion}|${fields.boundUserId}|${fields.bodyNonceB64}|${fields.ciphertextSha256}|${fields.plainSha256}`;
}

function importOfficialSigningKey(spkiB64: string): Promise<CryptoKey> {
  const cached = publicKeyCache.get(spkiB64);
  if (cached) return cached;
  const pending = (async () => {
    const spkiBytes = bytes(spkiB64);
    return crypto.subtle.importKey(
      'spki',
      spkiBytes,
      { name: 'ECDSA', namedCurve: 'P-256' },
      false,
      ['verify'],
    );
  })();
  pending.catch(() => {
    if (publicKeyCache.get(spkiB64) === pending) publicKeyCache.delete(spkiB64);
  });
  publicKeyCache.set(spkiB64, pending);
  return pending;
}

export function validateEncryptedEnvelope(value: unknown): asserts value is EncryptedPackEnvelope {
  if (!value || typeof value !== 'object')
    throw new PackCryptoError('INVALID_ENVELOPE', '内容包加密信封无效');
  const e = value as EncryptedPackEnvelope;
  if (
    e.formatVersion !== 1 ||
    typeof e.packId !== 'string' ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(e.packId) ||
    typeof e.packVersion !== 'string' ||
    e.packVersion.length > 128 ||
    !/^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.+-]+)?$/.test(e.packVersion) ||
    typeof e.boundUserId !== 'string' ||
    !/^\d{1,20}$/.test(e.boundUserId) ||
    !Number.isSafeInteger(e.issuedAt) ||
    !Number.isSafeInteger(e.expiresAt) ||
    e.issuedAt < 0 ||
    e.expiresAt <= e.issuedAt ||
    typeof e.plainSha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(e.plainSha256)
  )
    throw new PackCryptoError('INVALID_ENVELOPE', '内容包加密信封字段无效');
  try {
    bytes(e.wrapNonceB64, 12);
    bytes(e.wrappedDekB64, 48);
    bytes(e.bodyNonceB64, 12);
    if (bytes(e.ciphertextB64).length < 16) throw new Error();
  } catch {
    throw new PackCryptoError('INVALID_ENVELOPE', '内容包密文或随机数无效');
  }
}

/**
 * 解密前第 2 步与第 3 步强校验：
 * - Step 2：现算 `SHA-256(ciphertextBytes)` 恒定时间比对 `envelope.ciphertextSha256`
 * - Step 3：以内置官方 ECDSA P-256 公钥校验 `envelope.bodySignatureB64`
 * 任一步骤失败立即抛出 `PackCryptoError`，绝不进入 AES-GCM 解密。
 */
export async function verifyEnvelopeCiphertextAndSignature(
  envelope: EncryptedPackEnvelope,
  options: EnvelopePreVerifyOptions = {},
): Promise<void> {
  const strict = options.strict ?? isStrictPackVerificationEnabled();
  const publicKeyB64 = (options.publicKeyB64 ?? getOfficialPackSigningPublicKeyB64()).trim();
  if (strict && publicKeyB64.length === 0) {
    throw new PackCryptoError(
      'MISSING_SIGNING_PUBLIC_KEY',
      '严格内容包校验已开启，但缺少官方验签公钥（VITE_OFFICIAL_PACK_SIGNING_PUBKEY），已拒绝导入与解密',
    );
  }
  const mustVerifySignature =
    strict || (publicKeyB64.length > 0 && envelope.bodySignatureB64 !== undefined);
  const mustVerifyCipherHash =
    strict || envelope.ciphertextSha256 !== undefined || mustVerifySignature;

  let verifiedCiphertextSha256 = envelope.ciphertextSha256;

  if (mustVerifyCipherHash) {
    if (
      typeof envelope.ciphertextSha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(envelope.ciphertextSha256)
    ) {
      throw new PackCryptoError(
        'CIPHERTEXT_HASH_MISMATCH',
        '内容包缺少有效的密文 SHA-256 摘要，已拒绝导入与解密',
      );
    }
    let ciphertextBytes: Uint8Array<ArrayBuffer>;
    try {
      ciphertextBytes = bytes(envelope.ciphertextB64);
    } catch {
      throw new PackCryptoError('INVALID_ENVELOPE', '内容包密文编码无效');
    }
    const actualSha256 = sha256HexFromBuffer(
      await crypto.subtle.digest('SHA-256', ciphertextBytes),
    );
    if (!constantTimeEqualAscii(actualSha256, envelope.ciphertextSha256)) {
      throw new PackCryptoError(
        'CIPHERTEXT_HASH_MISMATCH',
        '内容包密文哈希与加密体不匹配，已拒绝导入与解密',
      );
    }
    verifiedCiphertextSha256 = actualSha256;
  }

  if (mustVerifySignature) {
    if (typeof envelope.bodySignatureB64 !== 'string' || envelope.bodySignatureB64.length === 0) {
      throw new PackCryptoError('INVALID_SIGNATURE', '内容包缺少官方服务端签名，已拒绝导入与解密');
    }
    let verified = false;
    try {
      const pubKey = await importOfficialSigningKey(publicKeyB64);
      const signatureBytes = bytes(envelope.bodySignatureB64, 64);
      const payload = formatPackBodySignaturePayload({
        packId: envelope.packId,
        packVersion: envelope.packVersion,
        boundUserId: envelope.boundUserId,
        bodyNonceB64: envelope.bodyNonceB64,
        ciphertextSha256: verifiedCiphertextSha256!,
        plainSha256: envelope.plainSha256,
      });
      verified = await crypto.subtle.verify(
        { name: 'ECDSA', hash: 'SHA-256' },
        pubKey,
        signatureBytes,
        utf8.encode(payload),
      );
    } catch {
      throw new PackCryptoError(
        'INVALID_SIGNATURE',
        '内容包官方签名格式无效或验签失败，已拒绝导入与解密',
      );
    }
    if (!verified) {
      throw new PackCryptoError('INVALID_SIGNATURE', '内容包官方签名校验未通过，已拒绝导入与解密');
    }
  }
}

/**
 * 解密前第 4 步账号强绑定校验（不依赖 PackKeyLease，供加密包文件导入在请求租约前先验账号）。
 */
export function verifyEnvelopeAccountBinding(
  envelope: EncryptedPackEnvelope,
  session: DiscordAuthSession | null,
  effectiveNow: number,
): asserts session is DiscordAuthSession {
  if (!session || session.expiresAt <= effectiveNow)
    throw new PackCryptoError('NOT_LOGGED_IN', '请先登录绑定的 Discord 账号');
  if (!session.access.eligible)
    throw new PackCryptoError('ACCESS_REVOKED', 'Discord 社区资格未通过验证');
  if (session.user.id !== envelope.boundUserId)
    throw new PackCryptoError('ACCOUNT_MISMATCH', '此内容包绑定于另一 Discord 账号，已拒绝解密');
}

export function verifyEnvelopeBinding(
  envelope: EncryptedPackEnvelope,
  lease: PackKeyLease | null,
  session: DiscordAuthSession | null,
  effectiveNow: number,
): asserts lease is PackKeyLease {
  verifyEnvelopeAccountBinding(envelope, session, effectiveNow);
  if (
    !lease ||
    lease.boundUserId !== session.user.id ||
    lease.packId !== envelope.packId ||
    lease.packVersion !== envelope.packVersion ||
    lease.issuedAt !== envelope.issuedAt ||
    lease.expiresAt !== envelope.expiresAt
  )
    throw new PackCryptoError('LEASE_REQUIRED', '内容包租约需要重新验证');
  if (!Number.isFinite(effectiveNow) || effectiveNow >= envelope.expiresAt)
    throw new PackCryptoError('EXPIRED', '内容包授权已到期，联网后将自动续期');
}

async function resolveLeaseHkdfKey(lease: PackKeyLease): Promise<CryptoKey> {
  const vaulted = leaseKeyVault.get(lease);
  if (vaulted) return vaulted;
  if (typeof lease.distributedKeyB64 !== 'string' || lease.distributedKeyB64.length === 0) {
    throw new Error('Missing lease key material');
  }
  const rawBytes = bytes(lease.distributedKeyB64, 32);
  try {
    return await crypto.subtle.importKey('raw', rawBytes, 'HKDF', false, ['deriveKey']);
  } finally {
    rawBytes.fill(0);
  }
}

async function unwrapPackDek(
  envelope: EncryptedPackEnvelope,
  lease: PackKeyLease,
  currentUserId: string,
): Promise<CryptoKey> {
  const material = await resolveLeaseHkdfKey(lease);
  const kek = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: utf8.encode(`${envelope.packId}:${envelope.packVersion}`),
      info: utf8.encode(`poem-pack-kek-v1|${currentUserId}|${envelope.expiresAt}`),
    },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['unwrapKey'],
  );
  return crypto.subtle.unwrapKey(
    'raw',
    bytes(envelope.wrappedDekB64, 48),
    kek,
    {
      name: 'AES-GCM',
      iv: bytes(envelope.wrapNonceB64, 12),
      additionalData: utf8.encode(
        `dps-pack-wrap-v1|${envelope.packId}|${envelope.packVersion}|${envelope.boundUserId}|${envelope.expiresAt}`,
      ),
    },
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
}

export async function decryptContentPackAtRuntime(
  envelope: EncryptedPackEnvelope,
  lease: PackKeyLease | null,
  session: DiscordAuthSession | null,
  effectiveNow: number,
  verifyOptions?: EnvelopePreVerifyOptions,
): Promise<ContentPack> {
  // 严格先验后解：1. 格式闸 -> 2. 密文哈希闸 -> 3. 官方签名闸 -> 4. 登录账号/租约绑定闸
  validateEncryptedEnvelope(envelope);
  await verifyEnvelopeCiphertextAndSignature(envelope, verifyOptions);
  verifyEnvelopeBinding(envelope, lease, session, effectiveNow);
  try {
    const dek = await unwrapPackDek(envelope, lease, session!.user.id);
    const compressed = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: bytes(envelope.bodyNonceB64, 12),
        additionalData: utf8.encode(
          `dps-pack-body-v1|${envelope.packId}|${envelope.packVersion}|${envelope.boundUserId}`,
        ),
      },
      dek,
      bytes(envelope.ciphertextB64),
    );
    const compressedBytes = new Uint8Array(compressed);
    let plainBytes: Uint8Array | undefined;
    try {
      const digest = sha256HexFromBuffer(await crypto.subtle.digest('SHA-256', compressedBytes));
      if (!constantTimeEqualAscii(digest, envelope.plainSha256)) throw new Error('Hash mismatch');
      plainBytes = gunzipSync(compressedBytes);
      const pack: unknown = JSON.parse(
        new TextDecoder('utf-8', { fatal: true }).decode(plainBytes),
      );
      const errors = validatePackOrThrow(pack).filter((note) => note.level === 'error');
      const content = pack as ContentPack;
      if (
        errors.length ||
        content.packId !== envelope.packId ||
        content.packVersion !== envelope.packVersion
      )
        throw new Error('Invalid content pack');
      return content;
    } finally {
      compressedBytes.fill(0);
      plainBytes?.fill(0);
    }
  } catch {
    throw new PackCryptoError('DECRYPT_FAILED', '内容包解密或完整性校验失败，请重新获取');
  }
}
