import { describe, expect, test } from 'vite-plus/test';
import { AuthValueResolver } from './value-resolver.ts';

describe('AuthValueResolver', () => {
  test('classifies literal, env, and command auth value forms', () => {
    const resolver = new AuthValueResolver();
    expect(resolver.classify('sk-literal-123')).toBe('literal');
    expect(resolver.classify('$OPENAI_API_KEY')).toBe('env');
    expect(resolver.classify('${ANTHROPIC_API_KEY}')).toBe('env');
    expect(resolver.classify('!op read op://vault/key')).toBe('command');
  });

  test('resolves literal strings and rejects empty strings to undefined', async () => {
    const resolver = new AuthValueResolver();
    await expect(resolver.resolve('sk-plain-value')).resolves.toBe('sk-plain-value');
    await expect(resolver.resolve('')).resolves.toBeUndefined();
  });

  test('resolves $ENV_VAR from the injected env map only', async () => {
    const resolver = new AuthValueResolver({
      env: { OPENAI_API_KEY: 'sk-from-env', EMPTY_KEY: '' },
    });
    await expect(resolver.resolve('$OPENAI_API_KEY')).resolves.toBe('sk-from-env');
    await expect(resolver.resolve('${OPENAI_API_KEY}')).resolves.toBe('sk-from-env');
    await expect(resolver.resolve('$EMPTY_KEY')).resolves.toBeUndefined();
    await expect(resolver.resolve('$MISSING_VAR')).resolves.toBeUndefined();
  });

  test('refuses !command unless a commandRunner is explicitly provided', async () => {
    const resolver = new AuthValueResolver();
    await expect(resolver.resolve('!echo secret')).rejects.toThrow(/disabled/i);
  });

  test('executes !command through the injected commandRunner and trims output', async () => {
    const seen: string[] = [];
    const resolver = new AuthValueResolver({
      commandRunner: async (command) => {
        seen.push(command);
        return '  sk-from-cmd\n';
      },
    });
    await expect(resolver.resolve('!pass show openai/api-key')).resolves.toBe('sk-from-cmd');
    expect(seen).toEqual(['pass show openai/api-key']);
    await expect(resolver.resolve('!   ')).rejects.toThrow(/must include a command/i);
  });

  test('resolves records and respects abort signals', async () => {
    const resolver = new AuthValueResolver({ env: { REGION: 'us-east-1' } });
    await expect(
      resolver.resolveRecord({ region: '$REGION', missing: '$NONE', mode: 'prod' }),
    ).resolves.toEqual({ region: 'us-east-1', mode: 'prod' });

    const controller = new AbortController();
    controller.abort();
    await expect(resolver.resolve('sk-1', controller.signal)).rejects.toThrow(/aborted/i);
  });
});
