import { labPreset, normalize, sample } from 'virtual:turn-reference';
import { apply } from './rule-engine.mjs';
import { parsePreset } from '../../src/core/turn/presets.ts';
import { makePatch } from '../../src/core/turn/preset-config.ts';
import { compilePreset } from '../../src/core/turn/preset-adapter.ts';

export const referenceRules = { ...sample, apply, normalize };
if (labPreset) {
  const draft = await parsePreset(labPreset);
  const patch = makePatch(draft, draft, sample.plan.hashes.preset);
  referenceRules.prompt = (
    await compilePreset(sample.prompt, labPreset, draft, patch, sample.plan.model)
  ).prompt;
}
