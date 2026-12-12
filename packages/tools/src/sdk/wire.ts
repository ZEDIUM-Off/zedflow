const forbiddenKeys = new Set(['__proto__', 'prototype', 'constructor']);

// A tagged tree avoids collisions with user JSON and preserves bigint across Pi's JSON wire.
export const encodeWire = (value: unknown): unknown => {
  if (typeof value === 'bigint') {
    return ['bigint', String(value)];
  }
  if (value === undefined) {
    return ['undefined'];
  }
  if (Array.isArray(value)) {
    return ['array', value.map(encodeWire)];
  }
  if (value !== null && typeof value === 'object') {
    assertPlainObject(value);
    return ['object', Object.entries(value).map(([key, child]) => [key, encodeWire(child)])];
  }
  assertPrimitive(value);
  return ['value', value];
};

const assertPrimitive = (value: unknown): void => {
  if (!['string', 'number', 'boolean'].includes(typeof value) && value !== null) {
    throw new Error('SDK values must be JSON values or bigint');
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error('SDK numbers must be finite');
  }
};

export const assertPlainObject = (value: object): void => {
  if (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null) {
    throw new Error('SDK objects must be plain object literals');
  }
  if (Object.keys(value).some((key) => forbiddenKeys.has(key))) {
    throw new Error('SDK prototype keys are unavailable');
  }
  if (
    Object.values(Object.getOwnPropertyDescriptors(value)).some(
      (d) => Object.hasOwn(d, 'get') || Object.hasOwn(d, 'set'),
    )
  ) {
    throw new Error('SDK accessors are unavailable');
  }
};

export const assertJsonInput = (value: unknown): void => {
  if (Array.isArray(value)) {
    value.forEach(assertJsonInput);
  } else if (value !== null && typeof value === 'object') {
    assertPlainObject(value);
    Object.values(value).forEach(assertJsonInput);
  } else {
    assertPrimitive(value);
  }
};

export const decodeExpression = `(node) => {
  switch(node[0]) {
    case 'bigint': return BigInt(node[1]);
    case 'undefined': return undefined;
    case 'array': return node[1].map(decode);
    case 'object': return Object.fromEntries(node[1].map(([key,value])=>[key,decode(value)]));
    case 'value': return node[1];
    default: throw Error('Invalid SDK wire value');
  }
}`;
