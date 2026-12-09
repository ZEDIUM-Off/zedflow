import { ConfigValidationError, type ConfigIssue } from '@zf/config';
import type { JsonSchemaObject } from '../schema/type-to-json-schema.ts';

const record = (value: unknown): JsonSchemaObject | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as JsonSchemaObject)
    : undefined;

const issue = (path: string, message: string): ConfigIssue[] => [
  { path, message, code: 'json_schema' },
];

const matchesType = (type: unknown, value: unknown): boolean => {
  switch (type) {
    case 'object':
      return record(value) !== undefined;
    case 'array':
      return Array.isArray(value);
    case 'null':
      return value === null;
    case 'integer':
      return Number.isInteger(value);
    case 'number':
      return typeof value === 'number' && Number.isFinite(value);
    case undefined:
      return true;
    default:
      return typeof value === type;
  }
};

const objectIssues = (
  schema: JsonSchemaObject,
  value: JsonSchemaObject,
  path: string,
): ConfigIssue[] => {
  const properties = record(schema['properties']) ?? {};
  const required = Array.isArray(schema['required']) ? (schema['required'] as unknown[]) : [];
  const missing = required.filter(
    (key): key is string => typeof key === 'string' && !Object.hasOwn(value, key),
  );
  return [
    ...missing.flatMap((key) =>
      issue(path ? `${path}.${key}` : key, 'Required property is missing'),
    ),
    ...Object.entries(value).flatMap(([key, child]) => {
      const childPath = path ? `${path}.${key}` : key;
      const rule = Object.hasOwn(properties, key)
        ? properties[key]
        : schema['additionalProperties'];
      return checkSchema(rule, child, childPath);
    }),
  ];
};

const arrayIssues = (
  schema: JsonSchemaObject,
  value: readonly unknown[],
  path: string,
): ConfigIssue[] => {
  const min = schema['minItems'];
  const max = schema['maxItems'];
  if (
    (typeof min === 'number' && value.length < min) ||
    (typeof max === 'number' && value.length > max)
  ) {
    return issue(path, 'Array length is outside schema bounds');
  }
  const prefix = Array.isArray(schema['prefixItems']) ? (schema['prefixItems'] as unknown[]) : [];
  return value.flatMap((child, index) =>
    checkSchema(
      index < prefix.length ? prefix[index] : schema['items'],
      child,
      path ? `${path}.${index}` : String(index),
    ),
  );
};

const constraintIssues = (
  schema: JsonSchemaObject,
  value: unknown,
  path: string,
): ConfigIssue[] => {
  if (Object.hasOwn(schema, 'const') && JSON.stringify(schema['const']) !== JSON.stringify(value)) {
    return issue(path, 'Value does not match const');
  }
  const choices = schema['enum'];
  if (
    Array.isArray(choices) &&
    !choices.some((choice: unknown) => JSON.stringify(choice) === JSON.stringify(value))
  ) {
    return issue(path, 'Value does not match enum');
  }
  const alternatives = schema['anyOf'];
  if (
    Array.isArray(alternatives) &&
    !alternatives.some((rule: unknown) => checkSchema(rule, value, path).length === 0)
  ) {
    return issue(path, 'Value does not match anyOf');
  }
  return [];
};

const checkSchema = (rule: unknown, value: unknown, path: string): ConfigIssue[] => {
  if (rule === false) {
    return issue(path, 'Value is not allowed');
  }
  const schema = record(rule) ?? {};
  if (!matchesType(schema['type'], value)) {
    return issue(path, `Expected ${String(schema['type'])}`);
  }
  const constraints = constraintIssues(schema, value, path);
  const obj = record(value);
  const children = Array.isArray(value) ? arrayIssues(schema, value, path) : [];
  return [
    ...constraints,
    ...children,
    ...(obj === undefined ? [] : objectIssues(schema, obj, path)),
  ];
};

export const validateJsonSchema = (schema: JsonSchemaObject, value: unknown): void => {
  const issues = checkSchema(schema, value, '');
  if (issues.length > 0) {
    throw new ConfigValidationError(issues);
  }
};
