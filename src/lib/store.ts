import { useSyncExternalStore } from 'react';
import { loadRaw, saveRaw } from './storage';
import { applyRemoteReports, type RemoteReport } from './remote';
import { applyResets } from './time';
import { emptyDatabase, type Account, type Database, type Device, type Settings } from './types';

export const newId = () => crypto.randomUUID();

let db: Database = emptyDatabase();
let ready = false;
let saveError: string | null = null;
/** The menu bar panel only reads; the dashboard window is the single writer. */
let readOnly = false;
let loadError: string | null = null;
const listeners = new Set<() => void>();
let saveTimer: ReturnType<typeof setTimeout> | undefined;
let saving: Promise<void> = Promise.resolve();

function emit() {
  for (const l of listeners) l();
}

function writeNow() {
  const json = JSON.stringify(db, null, 2);
  saving = saving
    .then(() => saveRaw(json))
    .then(() => {
      if (saveError) {
        saveError = null;
        emit();
      }
    })
    .catch((e) => {
      saveError = String(e);
      emit();
    });
  return saving;
}

let dirty = false;

function scheduleSave() {
  dirty = true;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    dirty = false;
    writeNow();
  }, 250);
}

/** Writes any pending change immediately; used before the app restarts for an update. */
export async function flushSave() {
  clearTimeout(saveTimer);
  if (dirty) {
    dirty = false;
    writeNow();
  }
  await saving;
}

function commit(next: Database) {
  if (next === db) return;
  db = next;
  emit();
  if (!readOnly) scheduleSave();
}

/** Fills in fields added in later versions so older files keep loading. */
/** Accounts used to have a single `project`; they now carry a list. */
function withProjects(a: Account): Account {
  const { project, ...rest } = a as Account & { project?: unknown };
  const list = Array.isArray(rest.projects) ? rest.projects : typeof project === 'string' ? [project] : [];
  return { ...rest, projects: cleanProjects(list) };
}

/** Trims, drops empties and repeats, keeps the order. */
export function cleanProjects(names: unknown[]): string[] {
  return [...new Set(names.filter((n): n is string => typeof n === 'string').map((n) => n.trim()).filter(Boolean))];
}

export function normalize(raw: unknown): Database {
  const base = emptyDatabase();
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Partial<Database>;
  return {
    version: 1,
    devices: Array.isArray(r.devices) ? r.devices.map((d) => ({ ...d, project: d.project ?? '', status: d.status === 'working' ? 'working' : 'idle', statusAt: d.statusAt ?? null })) : [],
    accounts: Array.isArray(r.accounts) ? r.accounts.map(withProjects) : [],
    usage: Array.isArray(r.usage) ? r.usage : [],
    settings: { ...base.settings, ...(r.settings ?? {}), notify: { ...base.settings.notify, ...(r.settings?.notify ?? {}) }, sync: { ...base.settings.sync, ...(r.settings?.sync ?? {}) } },
    notified: Array.isArray(r.notified) ? r.notified : [],
  };
}

export async function initStore(options: { readOnly?: boolean; onTick?: () => void } = {}) {
  readOnly = !!options.readOnly;
  try {
    const raw = await loadRaw();
    db = raw ? normalize(JSON.parse(raw)) : emptyDatabase();
  } catch (e) {
    // Never fall back to an empty database here: the next save would overwrite the user's file.
    loadError = String(e);
    emit();
    return;
  }
  ready = true;
  commit(applyResets(db, new Date(), newId));
  emit();
  options.onTick?.();
  setInterval(() => {
    commit(applyResets(db, new Date(), newId));
    options.onTick?.();
  }, 30_000);
}

/** Re-reads the file from disk; used by the menu bar panel each time it opens. */
export async function reloadStore() {
  const raw = await loadRaw();
  if (raw) commit(applyResets(normalize(JSON.parse(raw)), new Date(), newId));
}

const MAX_NOTIFIED = 500;

export function markNotified(keys: string[]) {
  if (keys.length === 0) return;
  commit({ ...db, notified: [...db.notified, ...keys].slice(-MAX_NOTIFIED) });
}

function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function useDb(): Database {
  return useSyncExternalStore(subscribe, () => db);
}

export function useStoreStatus() {
  const isReady = useSyncExternalStore(subscribe, () => ready);
  const error = useSyncExternalStore(subscribe, () => saveError);
  const failedToLoad = useSyncExternalStore(subscribe, () => loadError);
  return { ready: isReady, error, loadError: failedToLoad };
}

export function getDb(): Database {
  return db;
}

export function saveAccount(account: Account) {
  const prev = db.accounts.find((a) => a.id === account.id);
  // A brand-new account with no usage typed in has no reading yet, so the extension's first report can fill it.
  const usageChanged = prev
    ? prev.total.usedPct !== account.total.usedPct || prev.fable.usedPct !== account.fable.usedPct
    : account.total.usedPct > 0 || account.fable.usedPct > 0;
  const now = new Date().toISOString();
  let next: Account = usageChanged
    ? { ...account, total: { ...account.total, updatedAt: now }, fable: { ...account.fable, updatedAt: now } }
    : account;
  if ((prev?.renewalDate ?? null) !== account.renewalDate) next = { ...next, renewalUpdatedAt: now };
  // Sync state belongs to the app, not to the form: a reading that arrived while the editor was open must survive saving.
  if (prev) next = { ...next, remote: prev.remote, direct: prev.direct };
  commit({
    ...db,
    accounts: prev ? db.accounts.map((a) => (a.id === account.id ? next : a)) : [...db.accounts, next],
    usage: usageChanged
      ? [...db.usage, { id: newId(), accountId: next.id, at: now, total: next.total.usedPct, fable: next.fable.usedPct, source: 'manual' }]
      : db.usage,
  });
}

/** Changes fields the app maintains itself (sync state), without recording a usage entry. */
export function patchAccount(id: string, patch: Partial<Account>) {
  if (!db.accounts.some((a) => a.id === id)) return;
  commit({ ...db, accounts: db.accounts.map((a) => (a.id === id ? { ...a, ...patch } : a)) });
}

export function deleteAccount(id: string) {
  commit({ ...db, accounts: db.accounts.filter((a) => a.id !== id), usage: db.usage.filter((u) => u.accountId !== id) });
}

export function saveDevice(device: Device) {
  const prev = db.devices.find((d) => d.id === device.id);
  const exists = !!prev;
  if (prev ? prev.status !== device.status : device.status === 'working') device = { ...device, statusAt: new Date().toISOString() };
  commit({ ...db, devices: exists ? db.devices.map((d) => (d.id === device.id ? device : d)) : [...db.devices, device] });
}

export function setDeviceStatus(id: string, status: Device['status']) {
  const d = db.devices.find((x) => x.id === id);
  if (d && d.status !== status) saveDevice({ ...d, status });
}

export function deleteDevice(id: string) {
  commit({
    ...db,
    devices: db.devices.filter((d) => d.id !== id),
    accounts: db.accounts.map((a) => (a.deviceIds.includes(id) ? { ...a, deviceIds: a.deviceIds.filter((x) => x !== id) } : a)),
    settings: db.settings.thisDeviceId === id ? { ...db.settings, thisDeviceId: null } : db.settings,
  });
}

export function updateNotifySettings(patch: Partial<Settings['notify']>) {
  commit({ ...db, settings: { ...db.settings, notify: { ...db.settings.notify, ...patch } } });
}

export function updateSettings(patch: Partial<Settings>) {
  commit({ ...db, settings: { ...db.settings, ...patch } });
}

export function replaceDatabase(next: Database) {
  commit(applyResets(normalize(next), new Date(), newId));
}

/** Applies browser-extension reports and returns the ones that match no account. */
export function applyRemote(reports: RemoteReport[]): RemoteReport[] {
  const { db: next, unmatched } = applyRemoteReports(db, reports, newId);
  commit(applyResets(next, new Date(), newId));
  return unmatched;
}

/** Every project name used on an account or a device, for suggestions. */
export function allProjects(db: Database): string[] {
  return cleanProjects([...db.accounts.flatMap((a) => a.projects), ...db.devices.map((d) => d.project)]).sort((a, b) => a.localeCompare(b, 'fa'));
}

/** Renames a project on every account and device; an empty new name removes it from all of them. */
export function renamedProject(db: Database, from: string, to: string): Database {
  const next = to.trim();
  return {
    ...db,
    accounts: db.accounts.map((a) => (a.projects.includes(from) ? { ...a, projects: cleanProjects(a.projects.map((p) => (p === from ? next : p))) } : a)),
    devices: db.devices.map((d) => (d.project.trim() === from ? { ...d, project: next } : d)),
  };
}

export function renameProject(from: string, to: string) {
  commit(renamedProject(db, from, to));
}

export function deleteProject(name: string) {
  commit(renamedProject(db, name, ''));
}
