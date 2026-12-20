import type { EngineChoice } from './settings';

export interface PlanInput {
  engine: EngineChoice;
  perfectAuto: boolean;
  hasCloud: boolean;
  hasLlm: boolean;
  localSupported: boolean;
}

export interface EnginePlan {
  /** Use the on-device Translator for the instant tier. */
  local: boolean;
  /** Use the keyed cloud NMT provider for the instant tier. */
  cloud: boolean;
  /** Use the LLM as the base engine (no instant tier). */
  perfectBase: boolean;
  /** Show an instant line, then upgrade it in place with an LLM result. */
  perfectUpgrade: boolean;
  /** No engine is usable with the current settings. */
  none: boolean;
}

export function resolvePlan(input: PlanInput): EnginePlan {
  const { engine, perfectAuto, hasCloud, hasLlm, localSupported } = input;
  const none: EnginePlan = { local: false, cloud: false, perfectBase: false, perfectUpgrade: false, none: true };

  if (engine === 'perfect') {
    return hasLlm ? { local: false, cloud: false, perfectBase: true, perfectUpgrade: false, none: false } : none;
  }

  if (engine === 'ondevice') {
    if (!localSupported) return none;
    return { local: true, cloud: false, perfectBase: false, perfectUpgrade: perfectAuto && hasLlm, none: false };
  }

  if (engine === 'cloud') {
    if (!hasCloud) return none;
    return { local: false, cloud: true, perfectBase: false, perfectUpgrade: perfectAuto && hasLlm, none: false };
  }

  // auto: on-device first, then cloud NMT, then the LLM as the base engine.
  if (localSupported) {
    return {
      local: true,
      cloud: hasCloud,
      perfectBase: false,
      perfectUpgrade: perfectAuto && hasLlm,
      none: false,
    };
  }
  if (hasCloud) {
    return {
      local: false,
      cloud: true,
      perfectBase: false,
      perfectUpgrade: perfectAuto && hasLlm,
      none: false,
    };
  }
  if (hasLlm) {
    return { local: false, cloud: false, perfectBase: true, perfectUpgrade: false, none: false };
  }
  return none;
}
