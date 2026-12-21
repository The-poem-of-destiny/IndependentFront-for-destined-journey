import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateStrictPackBuildEnv } from '../../../vite.config';
import {
  decryptContentPackAtRuntime,
  PackCryptoError,
  validateEncryptedEnvelope,
  verifyEnvelopeAccountBinding,
  verifyEnvelopeCiphertextAndSignature,
} from '../../../src/ui/lib/pack-crypto';
import {
  isStrictPackVerificationEnabled,
  resetPackPolicyForTests,
  setPackPolicyForTests,
  validateCustomPresetImport,
  validateCustomWorldBookImport,
} from '../../../src/ui/lib/pack-policy';
import { parseRuleImport } from '../../../src/ui/components/settings/beautifier-import';
import {
  createTestPackSigningKeyPair,
  encryptPrivatePack,
  makeDiscordSession,
  makePrivatePack,
  PRIVATE_TEXT,
  renewPrivatePack,
  signTestPackEnvelope,
} from '../../helpers/pack-auth-fixture';

describe('Phase 3 解密前五步强校验与双块准入策略', () => {
  const officialKeyPair = createTestPackSigningKeyPair();

  beforeEach(() => {
    setPackPolicyForTests({
      strictPackVerification: true,
      officialPackSigningPublicKeyB64: officialKeyPair.publicKeyB64,
    });
  });

  afterEach(() => {
    resetPackPolicyForTests();
    vi.restoreAllMocks();
  });

  it('严格模式下拒绝明文 ContentPack JSON，且绝不调用 AES-GCM 解密', async () => {
    expect(isStrictPackVerificationEnabled()).toBe(true);
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const plainPack = makePrivatePack();

    expect(() => validateEncryptedEnvelope(plainPack)).toThrowError(PackCryptoError);
    await expect(
      decryptContentPackAtRuntime(
        plainPack as unknown as Parameters<typeof decryptContentPackAtRuntime>[0],
        null,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_ENVELOPE' });
    expect(decryptSpy).not.toHaveBeenCalled();
  });

  it('密文被篡改任意 1 字节或塞入明文字节时抛出 CIPHERTEXT_HASH_MISMATCH，且绝不调用 AES-GCM 解密', async () => {
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const download = encryptPrivatePack(makePrivatePack(), '123');
    const signed = signTestPackEnvelope(download.envelope, officialKeyPair.privateKey);

    const rawCipher = Buffer.from(signed.ciphertextB64, 'base64');
    rawCipher[0] = rawCipher[0]! ^ 0xff;
    const tamperedEnvelope = {
      ...signed,
      ciphertextB64: rawCipher.toString('base64'),
    };

    await expect(
      decryptContentPackAtRuntime(
        tamperedEnvelope,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'CIPHERTEXT_HASH_MISMATCH' });

    const stuffedPlaintext = {
      ...signed,
      ciphertextB64: Buffer.from(JSON.stringify(makePrivatePack()), 'utf8').toString('base64'),
    };
    await expect(
      decryptContentPackAtRuntime(
        stuffedPlaintext,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'CIPHERTEXT_HASH_MISMATCH' });

    const missingHash = { ...signed, ciphertextSha256: undefined };
    await expect(
      decryptContentPackAtRuntime(
        missingHash,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'CIPHERTEXT_HASH_MISMATCH' });

    expect(decryptSpy).not.toHaveBeenCalled();
  });

  it('伪造签名、缺失签名或使用第三方私钥自加密重算哈希均抛出 INVALID_SIGNATURE，且绝不调用 AES-GCM 解密', async () => {
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const attackerKeyPair = createTestPackSigningKeyPair();
    const download = encryptPrivatePack(makePrivatePack(), '123');

    // 攻击者用自己的私钥对合法密文和最新计算的 ciphertextSha256 自签名
    const selfSignedByAttacker = signTestPackEnvelope(
      download.envelope,
      attackerKeyPair.privateKey,
    );
    await expect(
      decryptContentPackAtRuntime(
        selfSignedByAttacker,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });

    // 缺失官方签名
    await expect(
      decryptContentPackAtRuntime(
        download.envelope,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });

    // 篡改 boundUserId（哪怕信封其他字段原样保留）导致签名不匹配，在账号闸前即被官方签名闸拦截
    const officialSigned = signTestPackEnvelope(download.envelope, officialKeyPair.privateKey);
    await expect(
      verifyEnvelopeCiphertextAndSignature({
        ...officialSigned,
        boundUserId: '999999',
      }),
    ).rejects.toMatchObject({ code: 'INVALID_SIGNATURE' });

    expect(decryptSpy).not.toHaveBeenCalled();
  });

  it('切换其他 Discord 账号、未登录或资格撤销时抛出账号绑定错误，且绝不调用 AES-GCM 解密', async () => {
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const download = encryptPrivatePack(makePrivatePack(), '123');
    const signed = signTestPackEnvelope(download.envelope, officialKeyPair.privateKey);

    await expect(
      decryptContentPackAtRuntime(
        signed,
        download.keyLease,
        makeDiscordSession('999888777'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'ACCOUNT_MISMATCH' });

    await expect(
      decryptContentPackAtRuntime(signed, download.keyLease, null, Date.now()),
    ).rejects.toMatchObject({ code: 'NOT_LOGGED_IN' });

    const revoked = makeDiscordSession('123');
    revoked.access.eligible = false;
    expect(() => verifyEnvelopeAccountBinding(signed, revoked, Date.now())).toThrowError(
      expect.objectContaining({ code: 'ACCESS_REVOKED' }),
    );

    expect(decryptSpy).not.toHaveBeenCalled();
  });

  it('WEB-01：严格模式缺少官方验签公钥时拒绝加载与解密，且构建期校验、Dockerfile、Compose 与 .env 模板完整贯通公钥与双开关', async () => {
    const decryptSpy = vi.spyOn(crypto.subtle, 'decrypt');
    const download = encryptPrivatePack(makePrivatePack(), '123');
    const signed = signTestPackEnvelope(download.envelope, officialKeyPair.privateKey);

    setPackPolicyForTests({
      strictPackVerification: true,
      officialPackSigningPublicKeyB64: '',
    });

    await expect(
      decryptContentPackAtRuntime(
        download.envelope,
        download.keyLease,
        makeDiscordSession('123'),
        Date.now(),
      ),
    ).rejects.toMatchObject({ code: 'MISSING_SIGNING_PUBLIC_KEY' });

    await expect(verifyEnvelopeCiphertextAndSignature(signed)).rejects.toMatchObject({
      code: 'MISSING_SIGNING_PUBLIC_KEY',
    });
    expect(decryptSpy).not.toHaveBeenCalled();

    // 构建期校验：非严格模式允许留空；Web 默认或显式严格模式缺公钥/非法公钥/错曲线均立即报错
    expect(() => validateStrictPackBuildEnv({})).not.toThrow();
    expect(() =>
      validateStrictPackBuildEnv({
        VITE_WEB_DEPLOY: 'true',
        VITE_STRICT_PACK_VERIFICATION: 'false',
      }),
    ).not.toThrow();
    expect(() => validateStrictPackBuildEnv({ VITE_WEB_DEPLOY: 'true' })).toThrow(
      /VITE_OFFICIAL_PACK_SIGNING_PUBKEY/,
    );
    expect(() =>
      validateStrictPackBuildEnv({
        VITE_STRICT_PACK_VERIFICATION: 'true',
        VITE_OFFICIAL_PACK_SIGNING_PUBKEY: '   ',
      }),
    ).toThrow(/VITE_OFFICIAL_PACK_SIGNING_PUBKEY/);
    expect(() =>
      validateStrictPackBuildEnv({
        VITE_WEB_DEPLOY: 'true',
        VITE_OFFICIAL_PACK_SIGNING_PUBKEY: 'not-valid-base64!',
      }),
    ).toThrow(/Base64/);

    const p384 = generateKeyPairSync('ec', { namedCurve: 'secp384r1' });
    const p384B64 = Buffer.from(p384.publicKey.export({ format: 'der', type: 'spki' })).toString(
      'base64',
    );
    expect(() =>
      validateStrictPackBuildEnv({
        VITE_WEB_DEPLOY: 'true',
        VITE_OFFICIAL_PACK_SIGNING_PUBKEY: p384B64,
      }),
    ).toThrow(/P-256/);

    expect(() =>
      validateStrictPackBuildEnv({
        VITE_WEB_DEPLOY: 'true',
        VITE_OFFICIAL_PACK_SIGNING_PUBKEY: officialKeyPair.publicKeyB64,
      }),
    ).not.toThrow();

    // 静态核对 Dockerfile / docker-compose.yml / .env.web.example 均贯通公钥、严格模式与预览锁
    const rootDir = resolve(__dirname, '../../..');
    const dockerfile = readFileSync(resolve(rootDir, 'deploy/web/Dockerfile'), 'utf8');
    const compose = readFileSync(resolve(rootDir, 'deploy/web/docker-compose.yml'), 'utf8');
    const envExample = readFileSync(resolve(rootDir, 'deploy/web/.env.web.example'), 'utf8');

    for (const key of [
      'VITE_OFFICIAL_PACK_SIGNING_PUBKEY',
      'VITE_STRICT_PACK_VERIFICATION',
      'VITE_WEB_PREVIEW_LOCK',
    ]) {
      expect(dockerfile).toContain(`ARG ${key}=`);
      expect(dockerfile).toContain(`ENV ${key}=\${${key}}`);
      expect(compose).toContain(`${key}:`);
      expect(envExample).toMatch(new RegExp(`^${key}=`, 'm'));
    }
  });

  it('合法同账号签名加密包与仅换头续期（POST /renew）完整通过五步校验并解密', async () => {
    const now = Date.now();
    const download = encryptPrivatePack(makePrivatePack(), '123', now, now + 60_000);
    const signedEnvelope = signTestPackEnvelope(download.envelope, officialKeyPair.privateKey);

    const decrypted = await decryptContentPackAtRuntime(
      signedEnvelope,
      download.keyLease,
      makeDiscordSession('123'),
      now + 1000,
    );
    expect(decrypted.packId).toBe('fixture');
    expect(decrypted.worldBooks?.[0]?.entries[0]?.content).toBe(PRIVATE_TEXT);

    // 模拟 POST /api/v1/pack/renew：只换头（issuedAt/expiresAt/wrapNonceB64/wrappedDekB64），不重签密文体
    const renewed = await renewPrivatePack(
      { envelope: signedEnvelope, keyLease: download.keyLease },
      now + 120_000,
    );
    expect(renewed.envelope.bodySignatureB64).toBe(signedEnvelope.bodySignatureB64);
    expect(renewed.envelope.ciphertextSha256).toBe(signedEnvelope.ciphertextSha256);

    const decryptedAfterRenew = await decryptContentPackAtRuntime(
      renewed.envelope,
      renewed.keyLease,
      makeDiscordSession('123'),
      now + 121_000,
    );
    expect(decryptedAfterRenew).toEqual(decrypted);
  });

  it('玩家自定义块导入校验拒绝 builtIn:true、fated: UID、整包 JSON、官方保留书/预设/美化规则 ID', () => {
    expect(validateCustomWorldBookImport(makePrivatePack())).toMatchObject({
      ok: false,
      code: 'OFFICIAL_PACK_REJECTED',
    });
    expect(
      validateCustomWorldBookImport({
        name: '偷渡内置书',
        builtIn: true,
        entries: {},
      }),
    ).toMatchObject({
      ok: false,
      code: 'BUILTIN_FLAG_REJECTED',
    });
    expect(
      validateCustomWorldBookImport({
        id: 'system_core',
        name: '撞官方保留 ID',
        entries: {},
      }),
    ).toMatchObject({
      ok: false,
      code: 'RESERVED_ID_REJECTED',
    });
    expect(
      validateCustomWorldBookImport({
        name: '夹带官方 UID',
        entries: {
          0: { uid: 'fated:system_core/secret', key: ['a'], content: 'secret' },
        },
      }),
    ).toMatchObject({
      ok: false,
      code: 'OFFICIAL_UID_REJECTED',
    });
    expect(
      validateCustomWorldBookImport({
        name: '玩家自建大陆设定',
        entries: {
          0: { key: ['北境'], content: '玩家原创设定' },
        },
      }),
    ).toEqual({ ok: true });

    expect(
      validateCustomPresetImport({
        id: 'placeholder-story-v1',
        prompts: [],
      }),
    ).toMatchObject({
      ok: false,
      code: 'RESERVED_ID_REJECTED',
    });
    expect(
      validateCustomPresetImport({
        name: '带出厂指纹',
        factorySeedHash: 'abc123',
        prompts: [],
      }),
    ).toMatchObject({
      ok: false,
      code: 'FACTORY_PRESET_REJECTED',
    });
    expect(
      validateCustomPresetImport({
        name: '我的文风预设',
        prompts: [{ identifier: 'my_style', name: '文风', content: '简洁明快', enabled: true }],
      }),
    ).toEqual({ ok: true });

    expect(
      parseRuleImport([
        {
          id: 'placeholder-aside',
          pattern: 'foo',
          replacement: 'bar',
        },
      ]),
    ).toContain('冲突');
    expect(
      parseRuleImport([
        {
          id: 'my-custom-rule',
          pattern: 'foo',
          replacement: 'bar',
        },
      ]),
    ).toMatchObject({
      replace: true,
      rules: [expect.objectContaining({ id: 'my-custom-rule', isBuiltin: false })],
    });
  });
});
