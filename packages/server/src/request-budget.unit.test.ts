import { describe, expect, it } from 'vite-plus/test';
import { RequestBudget } from './request-budget.ts';

describe('shared host request budget', () => {
  it('only admits finite in-flight work and reopens capacity on settlement', () => {
    const budget = new RequestBudget(2);
    expect(budget.acquire()).toBe(true);
    expect(budget.acquire()).toBe(true);
    expect(budget.acquire()).toBe(false);
    budget.release();
    expect(budget.acquire()).toBe(true);
    expect(budget.acquire()).toBe(false);
  });
});
