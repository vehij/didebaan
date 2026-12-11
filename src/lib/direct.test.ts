import { describe, expect, it } from 'vitest';
import { dueAccounts, judgeReading, type Reading } from './direct';
import type { Account } from './types';

const at = Date.parse('2026-10-26T10:00:00.000Z');
const reading = (payload: unknown): Reading => ({ data: encodeURIComponent(JSON.stringify(payload)), at });
const page = {
  ok: true,
  email: 'Main.Max@example.com',
  orgs: [{ uuid: 'org-1', name: 'Personal', rate_limit_tier: 'default_claude_max_20x' }],
  usage: {
    'org-1': {
      five_hour: { utilization: 11, resets_at: '2026-10-26T13:20:00Z' },
      seven_day: { utilization: 79, resets_at: '2026-10-29T18:00:00Z' },
      seven_day_fable: { utilization: 75, resets_at: '2026-10-29T18:00:00Z' },
    },
  },
};

describe('judgeReading', () => {
  it('turns what the page read into a report for the account', () => {
    const outcome = judgeReading({ email: 'main.max@example.com' }, reading(page));
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') return;
    expect(outcome.report).toMatchObject({
      email: 'main.max@example.com',
      plan: 'Max 20x',
      session: { pct: 11 },
      weekly: { pct: 79 },
      fable: { pct: 75 },
      capturedAt: '2026-10-26T10:00:00.000Z',
    });
  });

  it('reads the renewal date from the Billing page sentences', () => {
    const outcome = judgeReading({ email: 'main.max@example.com' }, reading({ ...page, billing: 'Your subscription will auto renew on Nov 12, 2026.' }));
    expect(outcome).toMatchObject({ kind: 'ok', report: { renewal: { date: '2026-11-12', autoRenew: true } } });
  });

  it('reads the renewal date from the separate Billing result', () => {
    const second = encodeURIComponent(JSON.stringify({ billing: 'Your subscription will end on Dec 3, 2026.' }));
    const outcome = judgeReading({ email: 'main.max@example.com' }, { ...reading(page), billing: second });
    expect(outcome).toMatchObject({ kind: 'ok', report: { renewal: { date: '2026-12-03', autoRenew: false } } });
    expect(judgeReading({ email: 'main.max@example.com' }, { ...reading(page), billing: '%7Bbroken' })).toMatchObject({ kind: 'ok' });
  });

  it('takes the email from the page when the account has none yet', () => {
    const outcome = judgeReading({ email: ' ' }, reading(page));
    expect(outcome).toMatchObject({ kind: 'ok', email: 'main.max@example.com' });
  });

  it('refuses a session that belongs to another account', () => {
    expect(judgeReading({ email: 'other@example.com' }, reading(page))).toEqual({ kind: 'wrong-account', email: 'main.max@example.com' });
  });

  it('reports an expired session, a timeout and unreadable data as errors', () => {
    expect(judgeReading({ email: 'a@b.co' }, reading({ ok: false, error: 'not-logged-in' }))).toEqual({ kind: 'error', error: 'not-logged-in' });
    expect(judgeReading({ email: 'a@b.co' }, { error: 'timeout', at })).toEqual({ kind: 'error', error: 'timeout' });
    expect(judgeReading({ email: 'a@b.co' }, { data: '%7Bnot json', at })).toEqual({ kind: 'error', error: 'unreadable' });
  });

  it('is ok without a report when the page has no usage numbers', () => {
    const outcome = judgeReading({ email: 'main.max@example.com' }, reading({ ...page, usage: {} }));
    expect(outcome).toMatchObject({ kind: 'ok', report: null });
  });
});

describe('dueAccounts', () => {
  const account = (id: string, active: boolean, direct: Account['direct']) => ({ id, active, direct }) as unknown as Account;
  const minutesAgo = (m: number) => new Date(at - m * 60_000).toISOString();
  const link = (checkedAt: string | null, error: string | null = null) => ({ linkedAt: minutesAgo(600), checkedAt, error });

  it('reads signed-in active accounts, but not ones read a moment ago', () => {
    const accounts = [
      account('old', true, link(minutesAgo(40))),
      account('fresh', true, link(minutesAgo(1))),
      account('failed', true, link(minutesAgo(1), 'timeout')),
      account('never', true, link(null)),
      account('inactive', false, link(minutesAgo(40))),
      account('manual', true, null),
    ];
    expect(dueAccounts(accounts, at)).toEqual(['old', 'failed', 'never']);
  });
});
