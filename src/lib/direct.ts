import { useSyncExternalStore } from 'react';
// @ts-expect-error plain JS module shared with the browser extension
import { parseBillingPage, parseUsage, planOf } from '../../extension/parse.js';
import type { RemoteReport } from './remote';
import { isTauri } from './storage';
import { applyRemote, getDb, patchAccount } from './store';
import type { Account } from './types';

/**
 * Accounts signed in to claude.ai inside Didebaan itself (see src-tauri/src/claude.rs): the app keeps
 * one cookie store per account and reads the usage numbers every half hour in a hidden window, so
 * no browser or extension has to stay open for them.
 */

/** What the native side hands over for one account: the page's result (URI-encoded JSON) or why there is none. */
export interface Reading {
  data?: string;
  error?: string;
  /** When it was read, in milliseconds since the epoch. */
  at: number;
}

interface Payload {
  ok: boolean;
  error?: string;
  email?: string | null;
  orgs?: { uuid?: string; name?: unknown; rate_limit_tier?: unknown; capabilities?: unknown }[];
  usage?: Record<string, unknown>;
  /** The Billing page's sentences that carry the subscription's date. */
  billing?: string;
}

type Limit = { pct: number; resetsAt: string | null } | null;
const parse = parseUsage as (usage: unknown) => { session: Limit; weekly: Limit; fable: Limit; products: { name: string; pct: number }[] };
const billing = parseBillingPage as (text: string) => { date: string; autoRenew: boolean } | null;
const plan = planOf as (org: unknown) => string | null;

export const DIRECT_DEVICE = 'دیده‌بان';

export function decodeReading(reading: Reading): Payload | null {
  if (!reading.data) return null;
  try {
    const payload = JSON.parse(decodeURIComponent(reading.data)) as Payload;
    return payload && typeof payload === 'object' ? payload : null;
  } catch {
    return null;
  }
}

/** Turns what the page read into the same report shape the extension sends; null when it carries no numbers. */
export function reportFromPayload(payload: Payload, email: string, at: number): RemoteReport | null {
  let found: RemoteReport | null = null;
  const renewal = typeof payload.billing === 'string' && payload.billing ? billing(payload.billing) : null;
  for (const org of payload.orgs ?? []) {
    const usage = org.uuid ? payload.usage?.[org.uuid] : undefined;
    if (!usage) continue;
    const r = parse(usage);
    if (!r.weekly && !r.fable && !r.session) continue;
    const when = new Date(at).toISOString();
    found = {
      email: email.toLowerCase(),
      orgId: org.uuid ?? null,
      orgName: typeof org.name === 'string' ? org.name : null,
      plan: plan(org),
      session: r.session,
      weekly: r.weekly,
      fable: r.fable,
      products: r.products,
      ...(renewal ? { renewal } : {}),
      device: DIRECT_DEVICE,
      capturedAt: when,
      receivedAt: when,
    };
  }
  return found;
}

export type ReadingOutcome =
  | { kind: 'ok'; email: string; report: RemoteReport | null }
  | { kind: 'error'; error: string }
  | { kind: 'wrong-account'; email: string };

/** Decides what a reading means for an account, without touching the store. */
export function judgeReading(account: Pick<Account, 'email'>, reading: Reading): ReadingOutcome {
  if (reading.error) return { kind: 'error', error: reading.error };
  const payload = decodeReading(reading);
  if (!payload) return { kind: 'error', error: 'unreadable' };
  if (!payload.ok) return { kind: 'error', error: payload.error || 'unknown' };
  const expected = account.email.trim().toLowerCase();
  const actual = (payload.email ?? '').toLowerCase();
  if (expected && actual && expected !== actual) return { kind: 'wrong-account', email: actual };
  const email = expected || actual;
  if (!email) return { kind: 'error', error: 'no-email' };
  return { kind: 'ok', email, report: reportFromPayload(payload, email, reading.at) };
}

// ---- transient UI state: who is being read, and messages from the last sign-in ----

interface DirectState {
  busy: boolean;
  /** Message per account id from its last sign-in attempt (e.g. signed in with another account). */
  messages: Record<string, string>;
}
let state: DirectState = { busy: false, messages: {} };
const listeners = new Set<() => void>();
function set(patch: Partial<DirectState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}
export function useDirectState(): DirectState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

async function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return (await import('@tauri-apps/api/core')).invoke<T>(cmd, args);
}

export const linkedAccounts = () => getDb().accounts.filter((a) => a.direct);

/** Applies one reading to its account. `fromLogin` marks the first reading after signing in. */
export function applyReading(accountId: string, reading: Reading, fromLogin = false) {
  const account = getDb().accounts.find((a) => a.id === accountId);
  if (!account || (!account.direct && !fromLogin)) return;
  const checkedAt = new Date(reading.at).toISOString();
  if (!fromLogin && account.direct?.checkedAt && account.direct.checkedAt >= checkedAt) return;
  const outcome = judgeReading(account, reading);
  if (outcome.kind === 'wrong-account') {
    // Never show one account's numbers on another's card: drop the session instead.
    patchAccount(accountId, { direct: null });
    void invoke('claude_forget', { accountId }).catch(() => {});
    set({ messages: { ...state.messages, [accountId]: `با اکانت دیگری وارد شدی (${outcome.email}). با ${account.email} وارد شو.` } });
    return;
  }
  const linkedAt = account.direct?.linkedAt ?? checkedAt;
  if (outcome.kind === 'error') {
    if (fromLogin) return;
    patchAccount(accountId, { direct: { linkedAt, checkedAt, error: outcome.error } });
    return;
  }
  patchAccount(accountId, { email: account.email.trim() ? account.email : outcome.email, direct: { linkedAt, checkedAt, error: null } });
  if (fromLogin) set({ messages: { ...state.messages, [accountId]: '' } });
  if (outcome.report) applyRemote([outcome.report]);
}

/** Opens claude.ai's sign-in for this account in its own window. */
export async function linkAccount(accountId: string) {
  set({ messages: { ...state.messages, [accountId]: '' } });
  try {
    await invoke('claude_login', { accountId });
  } catch (e) {
    set({ messages: { ...state.messages, [accountId]: `پنجره‌ی ورود باز نشد: ${String(e)}` } });
  }
}

/** Signs the account out of Didebaan and deletes its saved session. */
export async function unlinkAccount(accountId: string) {
  patchAccount(accountId, { direct: null });
  await invoke('claude_forget', { accountId }).catch(() => {});
}

/** Collects readings the native side took on its own schedule (also while the dashboard was closed). */
async function pull() {
  if (linkedAccounts().length === 0) return;
  try {
    const results = await invoke<Record<string, Reading>>('claude_results');
    for (const [id, reading] of Object.entries(results)) applyReading(id, reading);
  } catch {
    // The next pull will pick them up.
  }
}

/** Reads every signed-in account right now, one after another. */
export async function readDirectNow(only?: string) {
  if (!isTauri() || state.busy) return;
  const ids = linkedAccounts()
    .filter((a) => (only ? a.id === only : a.active))
    .map((a) => a.id);
  if (ids.length === 0) return;
  set({ busy: true });
  try {
    for (const accountId of ids) {
      try {
        applyReading(accountId, await invoke<Reading>('claude_poll', { accountId }));
      } catch {
        // One failing account must not stop the rest.
      }
    }
  } finally {
    set({ busy: false });
  }
}

export async function startDirect() {
  if (!isTauri()) return;
  const { listen } = await import('@tauri-apps/api/event');
  await listen<{ accountId: string; reading: Reading }>('claude-login', (e) => applyReading(e.payload.accountId, e.payload.reading, true));
  await listen('claude-updated', () => void pull());
  void pull();
  setInterval(() => void pull(), 60_000);
  window.addEventListener('focus', () => void pull());
}
