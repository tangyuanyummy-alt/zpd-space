// Registry of custom creative labs, keyed by component_id.
//
// A new issue may ship a bespoke interaction: create the component in
// this folder (see types.ts for the contract), register it here, and
// publish the issue with lab.kind = "custom" + this component_id. The
// four generic primitives in ../Lab.tsx remain available as fallbacks.

import type { CustomLabComponent } from "./types";
import { BayesianGachaLab } from "./BayesianGachaLab";

export const CUSTOM_LABS: Record<string, CustomLabComponent> = {
  "bayesian-gacha-balance": BayesianGachaLab,
};

export function resolveCustomLab(
  componentId: string,
): CustomLabComponent | undefined {
  return CUSTOM_LABS[componentId];
}
