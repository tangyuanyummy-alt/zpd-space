// Plugin contract for creative labs.
//
// Every issue's lab is one LabSpec. The four generic primitives
// (feedback-delay / curve-explorer / monte-carlo-sim / queue-state) are
// fallbacks; kind "custom" names a registered component in registry.ts
// and carries only its starting parameters, so each issue can invent the
// interaction form its topic deserves — clickable draws, a belief
// balance, a drag canvas, a game sandbox, queue animation, Web Audio
// rhythm play, anything — while LabShell + theme.css variables keep the
// visual language unified and phone-safe.
//
// To add a creative lab for a new issue:
//   1. Create client/src/labs/<YourLab>.tsx exporting a component that
//      accepts CustomLabProps. Reuse LabShell, StatusHeader, SliderRow,
//      PresetButtons and usePersistedParams from ./shared; style only
//      with theme.css variables (--surface, --surface-2, --border,
//      --accent, --accent-2, --text, --dim, status colors).
//   2. Register it in registry.ts under a kebab-case component_id.
//   3. Publish the issue with lab: { kind: "custom", component_id,
//      title, intro, insight, initial_params }.
//   4. Run bun run typecheck and bun run build; check 375px width for
//      truncation / overlap before publishing.

import type { ComponentType } from "react";
import type { ApiResponse } from "../api";
import type { api } from "../api";

export type LabSpec = ApiResponse<typeof api, "getState">["current"]["lab"];
export type CustomLabSpec = Extract<LabSpec, { kind: "custom" }>;
export type LabParams = Record<string, number>;

export interface CustomLabProps {
  lab: CustomLabSpec;
  /** Parameters persisted for this issue's slug, if the reader played before. */
  savedParams?: LabParams;
  /** Persist parameters (debounce inside via usePersistedParams). */
  onSave: (params: LabParams) => void;
}

export type CustomLabComponent = ComponentType<CustomLabProps>;
