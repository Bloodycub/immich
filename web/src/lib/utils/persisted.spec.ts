import { PersistedLocalStorage } from '#lib/utils/persisted.ts';
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

const key = 'persisted-spec';
const isCount = (value: unknown): value is { count: number } =>
  typeof value === 'object' && value !== null && typeof (value as { count: unknown }).count === 'number';

describe('PersistedLocalStorage', () => {
  afterEach(() => localStorage.removeItem(key));

  it('reads what was stored', () => {
    localStorage.setItem(key, JSON.stringify({ count: 2 }));

    expect(new PersistedLocalStorage(key, { count: 0 }, { valid: isCount }).current).toEqual({ count: 2 });
  });

  it('uses the default when the stored text is not JSON', () => {
    localStorage.setItem(key, 'all');

    expect(new PersistedLocalStorage(key, { count: 0 }).current).toEqual({ count: 0 });
  });

  it('uses the default when the stored value is not valid', () => {
    localStorage.setItem(key, JSON.stringify({ count: 'many' }));

    expect(new PersistedLocalStorage(key, { count: 0 }, { valid: isCount }).current).toEqual({ count: 0 });
  });

  it('uses the default when the storage cannot be read', () => {
    const read = vi.spyOn(localStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    onTestFinished(() => read.mockRestore());

    expect(new PersistedLocalStorage(key, { count: 0 }).current).toEqual({ count: 0 });
  });

  it('keeps a value in memory when the storage cannot be written', () => {
    const write = vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    onTestFinished(() => write.mockRestore());
    const persisted = new PersistedLocalStorage(key, { count: 0 });

    expect(() => {
      persisted.current = { count: 3 };
    }).not.toThrow();
    expect(persisted.current).toEqual({ count: 3 });
  });

  it('writes what is set', () => {
    const persisted = new PersistedLocalStorage(key, { count: 0 });
    persisted.current = { count: 4 };

    expect(localStorage.getItem(key)).toBe(JSON.stringify({ count: 4 }));
  });
});
