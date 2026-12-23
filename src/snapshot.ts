// Encode by value immediately. Holding the reader's reference can hide in-place writes.
// Each token is distinguishable from every other supported type (including bigint).
export function capture(input: unknown): string {
  if (input === undefined) throw new TypeError();
  let remaining = 100_000;
  const ancestors = new Set<object>();

  function visit(value: unknown, depth: number): string {
    if (--remaining < 0 || depth > 64) throw new RangeError();
    if (value === null) return "null";
    switch (typeof value) {
      case "string": return JSON.stringify(value);
      case "boolean": return String(value);
      case "undefined": return "undefined";
      case "bigint": return value + "n";
      case "number": return Object.is(value, -0) ? "-0" : String(value);
      case "object": break;
      default: throw new TypeError();
    }

    if (ancestors.has(value)) throw new TypeError();
    ancestors.add(value);
    const isArray = Array.isArray(value);
    const prototype = Object.getPrototypeOf(value);
    // A reader can run in another realm, e.g. the Vitest edge environment.
    if (!isArray && prototype !== null &&
        (Object.getPrototypeOf(prototype) !== null ||
         Object.getOwnPropertyDescriptor(prototype, "constructor")?.value?.name !== "Object")) {
      throw new TypeError();
    }

    function field(key: string) {
      const desc = Object.getOwnPropertyDescriptor(value, key);
      if (!desc?.enumerable || !("value" in desc)) throw new TypeError();
      return visit(desc.value, depth + 1);
    }
    const keys = Object.keys(value);
    if (Reflect.ownKeys(value).length !== keys.length + Number(isArray)) throw new TypeError();
    if (isArray && keys.length !== value.length) throw new TypeError();
    const encoded = isArray
      ? "[" + keys.map((_, i) => field(String(i))).join(",") + "]"
      : "{" + keys.sort().map(k => JSON.stringify(k) + ":" + field(k)).join(",") + "}";
    ancestors.delete(value);
    return encoded;
  }

  return visit(input, 0);
}
