/**
 * pack-policy.ts — 前端侧严格内容包校验与双块隔离策略门面。
 *
 * 负责读取 Vite 构建期环境变量（`VITE_STRICT_PACK_VERIFICATION` / `VITE_WEB_DEPLOY` /
 * `VITE_OFFICIAL_PACK_SIGNING_PUBKEY`）并同步进引擎层真源 `@engine/content/pack-policy-runtime`，
 * 同时向单测暴露可控覆写/重置钩子。
 */

import {
  configurePackPolicy,
  extractEncryptedEnvelopeCandidate,
  getOfficialPackSigningPublicKeyB64,
  isEncryptedEnvelopeCandidate,
  isReservedOfficialBookId,
  isStrictPackVerificationEnabled,
  validateCustomPresetImport,
  validateCustomWorldBookImport,
  type PackPolicyConfig,
} from '@engine/content/pack-policy-runtime';

function resolveEnvPackPolicy(): PackPolicyConfig {
  const rawStrict = String(import.meta.env.VITE_STRICT_PACK_VERIFICATION ?? '').trim();
  const rawWeb = String(import.meta.env.VITE_WEB_DEPLOY ?? '').trim();
  const strictPackVerification =
    rawStrict === 'true' || (rawStrict !== 'false' && rawWeb === 'true');
  const officialPackSigningPublicKeyB64 = String(
    import.meta.env.VITE_OFFICIAL_PACK_SIGNING_PUBKEY ?? '',
  ).trim();
  return {
    strictPackVerification,
    officialPackSigningPublicKeyB64,
  };
}

/** 从当前构建环境变量初始化双块与严格校验策略（幂等）。 */
export function initPackPolicyFromEnv(): PackPolicyConfig {
  const resolved = resolveEnvPackPolicy();
  configurePackPolicy(resolved);
  return resolved;
}

/** 仅供单测覆写策略开关与官方验签公钥；afterEach 调用 `resetPackPolicyForTests()` 还原。 */
export function setPackPolicyForTests(patch: Partial<PackPolicyConfig>): void {
  configurePackPolicy(patch);
}

/** 还原为当前构建环境变量决定的默认策略（单测 afterEach 清理用）。 */
export function resetPackPolicyForTests(): void {
  configurePackPolicy(resolveEnvPackPolicy());
}

// 模块首次加载即同步一次环境变量，保证早于 main.ts 运行的消费方同样拿到一致配置。
initPackPolicyFromEnv();

export {
  extractEncryptedEnvelopeCandidate,
  getOfficialPackSigningPublicKeyB64,
  isEncryptedEnvelopeCandidate,
  isReservedOfficialBookId,
  isStrictPackVerificationEnabled,
  validateCustomPresetImport,
  validateCustomWorldBookImport,
};
