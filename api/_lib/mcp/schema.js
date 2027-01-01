// The small part of JSON Schema the tools use, for describing their input and for checking it.
import { ToolError } from "./errors.js";

export const s = {
  text: (description, max = 300) => ({ type: "string", maxLength: max, description }),
  id: (description) => ({ type: "string", pattern: "^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$", description }),
  date: (description) => ({ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description: `${description} (YYYY-MM-DD)` }),
  email: (description) => ({ type: "string", maxLength: 160, pattern: "^[^\\s@]+@[^\\s@]+\\.[^\\s@]{2,}$", description }),
  number: (description, minimum, maximum) => ({ type: "number", ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }), description }),
  int: (description, minimum, maximum) => ({ type: "integer", ...(minimum !== undefined && { minimum }), ...(maximum !== undefined && { maximum }), description }),
  bool: (description) => ({ type: "boolean", description }),
  oneOf: (values, description) => ({ type: "string", enum: values, description }),
  list: (items, description, maxItems = 50) => ({ type: "array", items, maxItems, description }),
  object: (properties, required = [], description) => ({ type: "object", properties, required, additionalProperties: false, ...(description && { description }) }),
};

const isType = {
  string: (v) => typeof v === "string", number: (v) => typeof v === "number" && Number.isFinite(v), integer: (v) => Number.isInteger(v),
  boolean: (v) => typeof v === "boolean", array: Array.isArray, object: (v) => Boolean(v) && typeof v === "object" && !Array.isArray(v),
};

const realDate = (v) => { const d = new Date(`${v}T12:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v); };

/** Throws ToolError("bad_input") naming the first field that is wrong. */
export function check(schema, value, at = "") {
  const fail = (why) => { throw new ToolError("bad_input", 400, `${at || "arguments"}: ${why}`); };
  if (!isType[schema.type](value)) fail(`expected ${schema.type}`);
  if (schema.enum && !schema.enum.includes(value)) fail(`must be one of ${schema.enum.join(", ")}`);
  if (schema.type === "string") {
    if (schema.maxLength && value.length > schema.maxLength) fail(`longer than ${schema.maxLength} characters`);
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) fail("has the wrong form");
    if (/^\d{4}-\d{2}-\d{2}$/.test(value) && schema.pattern?.includes("\\d{2}-\\d{2}") && !realDate(value)) fail("is not a date in the calendar");
  }
  if (schema.minimum !== undefined && value < schema.minimum) fail(`below ${schema.minimum}`);
  if (schema.maximum !== undefined && value > schema.maximum) fail(`above ${schema.maximum}`);
  if (schema.type === "array") {
    if (value.length > schema.maxItems) fail(`more than ${schema.maxItems} items`);
    value.forEach((v, i) => check(schema.items, v, `${at}[${i}]`));
  }
  if (schema.type === "object") {
    for (const k of schema.required || []) if (value[k] === undefined) fail(`${k} is required`);
    for (const [k, v] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties, k)) fail(`unknown field ${k}`);
      check(schema.properties[k], v, at ? `${at}.${k}` : k);
    }
  }
}
