/** Types for the verbatim copy of sci-skills' json-schema.mjs (see UPSTREAM.md). Not part of the upstream file. */
export interface SchemaError {
  path: (string | number)[];
  message: string;
  /** The description of the schema rule that failed, when that schema describes itself. */
  rule?: string;
}
export function validate(schema: unknown, value: unknown): SchemaError[];
