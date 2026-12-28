/** ARCH-043 Admin-owned, closed policy authoring contracts. No browser-supplied contract is trusted. */
export type FieldContract =
  | {
      name: string;
      kind: "integer";
      label: string;
      description: string;
      min?: number;
      max?: number;
      unit?: string;
      section?: string;
    }
  | {
      name: string;
      kind: "boolean";
      label: string;
      description: string;
      control?: "switch";
    }
  | {
      name: string;
      kind: "string";
      label: string;
      description: string;
      maxLength: number;
      optional?: boolean;
      pattern?: "model-id" | "bucket";
    }
  | {
      name: string;
      kind: "enum";
      label: string;
      description: string;
      options: readonly string[];
    }
  | {
      name: string;
      kind: "nullable-https-url";
      label: string;
      description: string;
      maxLength: number;
      purpose?: "r2";
      optional?: boolean;
    }
  | {
      name: string;
      kind: "secret";
      label: string;
      description: string;
      revealable: boolean;
      optional?: boolean;
    };

export type ConfigurationContract = Readonly<{
  key: string;
  title: string;
  description: string;
  kind: "policy" | "secret";
  fields: readonly FieldContract[];
  defaults?: Readonly<Record<string, unknown>>;
  defaultsOnRead?: boolean;
  canReset: boolean;
  requiredRole: "SUPER_ADMIN";
  editor?: "routing-agent";
  /** Server-owned validation for a structured policy; never sent to the browser. */
  validate?: (input: unknown) => ValidationResult;
  /** A single, server-owned cross-field predicate. Never serialised for browser execution. */
  refine?: (values: Readonly<Record<string, unknown>>) => string | null;
}>;
export type PublicContract = Omit<ConfigurationContract, "refine" | "validate">;
export type Registry = ReadonlyMap<string, ConfigurationContract>;
export type ValidationResult =
  | { ok: true; values: Record<string, unknown> }
  | { ok: false; fieldErrors: Record<string, string>; message: string };
