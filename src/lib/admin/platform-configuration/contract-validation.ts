import type { ConfigurationContract, ValidationResult } from "./contract-types";

/** Only fully qualified, public HTTPS destinations without embedded secrets. */
export function isSafeHttpsUrl(input: string, purpose?: "r2"): boolean {
  try {
    if (
      input.length > 2048 ||
      input.trim() !== input ||
      /[\s\x00-\x1f]/.test(input)
    )
      return false;
    const url = new URL(input);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      (url.port && url.port !== "443")
    )
      return false;
    const host = url.hostname.toLowerCase();
    if (
      !host.includes(".") ||
      host === "localhost" ||
      /\.(?:local|localhost|test|invalid|example|internal)$/.test(host)
    )
      return false;
    if (
      /^(?:127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(?:1[6-9]|2[0-9]|3[01])\.)/.test(
        host,
      )
    )
      return false;
    if (host.startsWith("[") || /^\d+(?:\.\d+){3}$/.test(host)) return false;
    if (
      purpose === "r2" &&
      (url.pathname !== "/" || /(?:^|\.)example\.(?:com|net|org)$/.test(host))
    )
      return false;
    return true;
  } catch {
    return false;
  }
}

export function validateConfiguration(
  contract: ConfigurationContract,
  input: unknown,
): ValidationResult {
  const errors: Record<string, string> = {};
  if (
    contract.kind !== "policy" ||
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    return {
      ok: false,
      fieldErrors: {},
      message: "A supported non-secret policy object is required.",
    };
  }
  if (contract.validate) return contract.validate(input);
  const record = input as Record<string, unknown>;
  const fields = new Map(contract.fields.map((field) => [field.name, field]));
  for (const key of Object.keys(record))
    if (!fields.has(key)) errors[key] = "Unrecognised field.";
  const values: Record<string, unknown> = {};
  for (const field of contract.fields) {
    const value = record[field.name];
    if (field.kind === "secret") {
      errors[field.name] = "Secrets cannot be written with the policy editor.";
      continue;
    }
    switch (field.kind) {
      case "integer":
        if (
          typeof value !== "number" ||
          !Number.isSafeInteger(value) ||
          (field.min !== undefined && value < field.min) ||
          (field.max !== undefined && value > field.max)
        )
          errors[field.name] =
            field.min !== undefined && field.max !== undefined
              ? `Enter a whole number from ${field.min} to ${field.max}.`
              : "Enter a whole number.";
        else values[field.name] = value;
        break;
      case "boolean":
        if (typeof value !== "boolean")
          errors[field.name] = "Choose true or false.";
        else values[field.name] = value;
        break;
      case "enum":
        if (typeof value !== "string" || !field.options.includes(value))
          errors[field.name] = "Select an approved value.";
        else values[field.name] = value;
        break;
      case "string":
        if (
          typeof value !== "string" ||
          !value.trim() ||
          value.length > field.maxLength ||
          value.trim() !== value ||
          /[\x00-\x1f]/.test(value)
        )
          errors[field.name] =
            `Enter text up to ${field.maxLength} characters.`;
        else if (
          field.pattern === "model-id" &&
          !/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(value)
        )
          errors[field.name] = "Invalid model identifier.";
        else if (
          field.pattern === "bucket" &&
          (!/^(?!.*\.\.)(?!.*\.-|.*-\.)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/.test(
            value,
          ) ||
            /^\d+\.\d+\.\d+\.\d+$/.test(value) ||
            [
              "configured-bucket",
              "example-bucket",
              "your-bucket",
              "bucket-name",
            ].includes(value))
        )
          errors[field.name] = "Invalid or placeholder bucket name.";
        else values[field.name] = value;
        break;
      case "nullable-https-url":
        if (value === undefined && field.optional) values[field.name] = null;
        else if (
          field.purpose === "r2" &&
          (typeof value !== "string" || !isSafeHttpsUrl(value, "r2"))
        )
          errors[field.name] =
            "A valid, non-placeholder public HTTPS R2 endpoint is required.";
        else if (
          field.purpose !== "r2" &&
          value !== null &&
          (typeof value !== "string" || !isSafeHttpsUrl(value))
        )
          errors[field.name] =
            "Use an HTTPS URL without credentials, query parameters or fragments, or leave blank.";
        else if (typeof value === "string" && value.length > field.maxLength)
          errors[field.name] = `Maximum ${field.maxLength} characters.`;
        else values[field.name] = value;
        break;
    }
  }
  if (Object.keys(errors).length === 0 && contract.refine) {
    const message = contract.refine(values);
    if (message) errors._form = message;
  }
  return Object.keys(errors).length
    ? {
        ok: false,
        fieldErrors: errors,
        message: "Correct the highlighted fields.",
      }
    : { ok: true, values };
}
