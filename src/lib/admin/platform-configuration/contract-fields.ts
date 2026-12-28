import type { FieldContract } from "./contract-types";

/** Environment names are documentation hints only; PostgreSQL is the configuration store. */
export const withEnvironmentReference = (
  field: FieldContract,
  name: string,
): FieldContract => ({
  ...field,
  description: `${field.description} Environment variable: ${name}.`,
});

export const integer = (
  name: string,
  label: string,
  min: number,
  max: number,
  unit?: string,
): Extract<FieldContract, { kind: "integer" }> => ({
  name,
  label,
  kind: "integer",
  min,
  max,
  unit,
  description: `Whole number from ${min} to ${max}${unit ? ` ${unit}` : ""}.`,
});

export const wholeNumber = (
  name: string,
  label: string,
  unit?: string,
): Extract<FieldContract, { kind: "integer" }> => ({
  name,
  label,
  kind: "integer",
  unit,
  description: unit ? `Whole number in ${unit}.` : "Whole number.",
});

export const httpsUrl = (
  name: string,
  label: string,
  description: string,
): Extract<FieldContract, { kind: "nullable-https-url" }> => ({
  name,
  label,
  kind: "nullable-https-url",
  maxLength: 2048,
  description,
});
