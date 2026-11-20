// Development-only helpers. Import from "@aries/sdk/dev"; never ship this entry in production builds.
import type { AriesEvent } from "./generated/schema-types.js";
import { validateEvent } from "./generated/validate.js";

/** Validates an event against the Aries JSON Schemas and returns readable errors. */
export function devValidator(event: AriesEvent): string[] {
  if (validateEvent(event)) return [];
  return (validateEvent.errors ?? [])
    .filter((e) => e.keyword !== "if")
    .map((e) => {
      const extra = typeof e.params.additionalProperty === "string" ? `: ${e.params.additionalProperty}` : "";
      return `${e.instancePath || "/"} ${e.message ?? e.keyword}${extra}`;
    });
}
