import { describe, expect, it } from 'vitest';
import { resolvePlan } from '@/shared/plan';

const base = { perfectAuto: false, hasCloud: false, hasLlm: false, localSupported: false };

describe('resolvePlan', () => {
  it('auto with on-device uses local first and keeps cloud as fallback', () => {
    expect(resolvePlan({ ...base, engine: 'auto', localSupported: true, hasCloud: true })).toEqual({
      local: true,
      cloud: true,
      perfectBase: false,
      perfectUpgrade: false,
      none: false,
    });
  });

  it('auto with on-device and perfectAuto adds the upgrade when a key exists', () => {
    expect(
      resolvePlan({ ...base, engine: 'auto', localSupported: true, hasLlm: true, perfectAuto: true }),
    ).toMatchObject({ local: true, perfectUpgrade: true, perfectBase: false, none: false });
  });

  it('auto without on-device falls to cloud', () => {
    expect(resolvePlan({ ...base, engine: 'auto', hasCloud: true })).toEqual({
      local: false,
      cloud: true,
      perfectBase: false,
      perfectUpgrade: false,
      none: false,
    });
  });

  it('auto without instant engines uses the LLM as the base engine', () => {
    expect(resolvePlan({ ...base, engine: 'auto', hasLlm: true })).toEqual({
      local: false,
      cloud: false,
      perfectBase: true,
      perfectUpgrade: false,
      none: false,
    });
  });

  it('auto with nothing configured reports none', () => {
    expect(resolvePlan({ ...base, engine: 'auto' }).none).toBe(true);
  });

  it('ondevice without support reports none', () => {
    expect(resolvePlan({ ...base, engine: 'ondevice' })).toEqual({
      local: false,
      cloud: false,
      perfectBase: false,
      perfectUpgrade: false,
      none: true,
    });
  });

  it('ondevice with perfectAuto upgrades when supported and keyed', () => {
    expect(
      resolvePlan({ ...base, engine: 'ondevice', localSupported: true, hasLlm: true, perfectAuto: true }),
    ).toMatchObject({ local: true, perfectUpgrade: true, none: false });
  });

  it('cloud requires a key', () => {
    expect(resolvePlan({ ...base, engine: 'cloud' }).none).toBe(true);
    expect(resolvePlan({ ...base, engine: 'cloud', hasCloud: true })).toMatchObject({
      cloud: true,
      none: false,
    });
  });

  it('perfect requires an LLM key and becomes the base engine', () => {
    expect(resolvePlan({ ...base, engine: 'perfect' }).none).toBe(true);
    expect(resolvePlan({ ...base, engine: 'perfect', hasLlm: true, localSupported: true })).toEqual({
      local: false,
      cloud: false,
      perfectBase: true,
      perfectUpgrade: false,
      none: false,
    });
  });
});
