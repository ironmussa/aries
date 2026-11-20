// Generated from spec/v0.1/schema by scripts/generate.mjs. Do not edit.
export interface ValidationError {
  instancePath: string;
  keyword: string;
  message?: string;
  params: Record<string, unknown>;
}
export declare function validateEvent(data: unknown): boolean & { errors?: ValidationError[] | null };
export declare namespace validateEvent {
  let errors: ValidationError[] | null | undefined;
}
