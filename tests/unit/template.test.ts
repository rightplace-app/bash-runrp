import { describe, expect, it } from "vitest";

import {
  ENV_PREFIX,
  effectiveValues,
  parseVariables,
  substitute,
  toEnv,
  unboundVariables,
} from "../../src/lib/template.js";

describe("parseVariables", () => {
  it("returns each distinct placeholder once, in first-appearance order", () => {
    expect(parseVariables("echo {{b}} {{a}} {{b}}")).toEqual(["b", "a"]);
  });

  it("tolerates inner whitespace", () => {
    expect(parseVariables("echo {{ name }}")).toEqual(["name"]);
  });

  it("ignores names that aren't shell identifiers", () => {
    expect(parseVariables("echo {{1bad}} {{with-dash}} {{ok_1}}")).toEqual(["ok_1"]);
  });

  it("finds nothing in a script with no placeholders", () => {
    expect(parseVariables("ls -la")).toEqual([]);
  });
});

describe("substitute", () => {
  it("splices the value in verbatim, without shell-escaping", () => {
    expect(substitute("echo {{a}}", { a: "hello world" })).toBe("echo hello world");
  });

  it("replaces every occurrence", () => {
    expect(substitute("{{a}}-{{a}}", { a: "x" })).toBe("x-x");
  });

  it("leaves an unbound placeholder verbatim rather than blanking it", () => {
    // A typo must be visible in the output, not silently vanish.
    expect(substitute("echo {{naem}}", { name: "x" })).toBe("echo {{naem}}");
  });

  it("substitutes an explicitly empty value", () => {
    expect(substitute("echo [{{a}}]", { a: "" })).toBe("echo []");
  });

  it("does not re-scan the substituted text", () => {
    // A value that itself looks like a placeholder must not be expanded.
    expect(substitute("{{a}}", { a: "{{b}}", b: "boom" })).toBe("{{b}}");
  });
});

describe("unboundVariables", () => {
  it("lists placeholders with no supplied value", () => {
    expect(unboundVariables("{{a}} {{b}}", { a: "1" })).toEqual(["b"]);
  });

  it("treats an empty-string value as bound", () => {
    expect(unboundVariables("{{a}}", { a: "" })).toEqual([]);
  });
});

describe("toEnv", () => {
  it("prefixes every value", () => {
    expect(toEnv({ a: "1", b: "2" })).toEqual({
      [`${ENV_PREFIX}a`]: "1",
      [`${ENV_PREFIX}b`]: "2",
    });
  });
});

describe("effectiveValues", () => {
  it("prefers the saved override over the default", () => {
    expect(
      effectiveValues([{ name: "a", default_value: "d", saved_value: "s" }]),
    ).toEqual({ a: "s" });
  });

  it("falls back to the default when there is no override", () => {
    expect(
      effectiveValues([{ name: "a", default_value: "d", saved_value: null }]),
    ).toEqual({ a: "d" });
  });

  it("treats a saved empty string as a real override, not 'unset'", () => {
    expect(
      effectiveValues([{ name: "a", default_value: "d", saved_value: "" }]),
    ).toEqual({ a: "" });
  });
});
