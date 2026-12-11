export type Plan = 'Pro' | 'Max 5x' | 'Max 20x' | 'Team' | 'Enterprise';
export const PLANS: Plan[] = ['Pro', 'Max 5x', 'Max 20x', 'Team', 'Enterprise'];

export type DeviceKind = 'laptop' | 'desktop' | 'server';
/** Whether someone is currently working on the device, set by hand. */
export type DeviceStatus = 'working' | 'idle';

export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  os: string;
  /** Free-text project this device is used for; shares suggestions with account projects. */
  project: string;
  status: DeviceStatus;
  /** When `status` last changed; null if never set. */
  statusAt: string | null;
  note: string;
  createdAt: string;
}

/** Weekday follows JS Date#getDay(): 0 = Sunday … 6 = Saturday. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface WeeklyLimit {
  /** Percentage of the weekly limit already used, 0–100. */
  usedPct: number;
  resetWeekday: Weekday;
  /** Local time of the weekly reset, "HH:MM". */
  resetTime: string;
  /** When usedPct was last entered (ISO). Used to detect a reset that happened since. */
  updatedAt: string | null;
}

/** What the browser extension last reported for an account, via the sync server. */
export interface RemoteInfo {
  capturedAt: string;
  receivedAt: string;
  device: string | null;
  orgName: string | null;
  /** Share of this week's usage per product (Claude Code, Chats, Cowork, Other). */
  products: { name: string; pct: number }[];
  /** False when the Billing page says the subscription ends instead of renewing. */
  autoRenew?: boolean | null;
  /** Which limits the last report carried; a missing one keeps its previous value. */
  hasWeekly?: boolean;
  hasFable?: boolean;
  /** The 5-hour session limit, for accounts that have one. `resetsAt` is null while no session is running. */
  session?: { pct: number; resetsAt: string | null } | null;
}

export interface Account {
  id: string;
  label: string;
  email: string;
  /** Free-text names of the projects this account is working on, e.g. "پروژه میرزا". */
  projects: string[];
  plan: Plan;
  active: boolean;
  deviceIds: string[];
  total: WeeklyLimit;
  fable: WeeklyLimit;
  /** When true, the Fable limit resets at the same weekday/time as the total limit. */
  fableSameReset: boolean;
  /** Gregorian date of the next renewal, "YYYY-MM-DD", or null when unknown. */
  renewalDate: string | null;
  /** When renewalDate was last set by hand; a later Billing-page reading replaces it. */
  renewalUpdatedAt?: string | null;
  remindDaysBefore: number;
  note: string;
  createdAt: string;
  /** Present once the browser extension has reported usage for this account's email. */
  remote?: RemoteInfo | null;
  /** Present while the account is signed in to claude.ai inside Didebaan, which then reads its usage itself. */
  direct?: DirectLink | null;
}

export interface DirectLink {
  linkedAt: string;
  /** When Didebaan last tried to read this account. */
  checkedAt: string | null;
  /** Why the last try gave no numbers ("not-logged-in", "timeout", …); null when it worked. */
  error: string | null;
}

export interface UsageEntry {
  id: string;
  accountId: string;
  at: string;
  total: number;
  fable: number;
  /** "manual" when entered by the user, "reset" when zeroed by a weekly reset. */
  source: 'manual' | 'reset' | 'sync';
}

export interface NotifySettings {
  /** A limit crosses the warning threshold. */
  limit: boolean;
  /** A weekly limit was reset. */
  reset: boolean;
  /** A renewal is within the account's reminder window. */
  renewal: boolean;
}

export interface Settings {
  warnAt: number;
  /** Calendar used to show and pick dates. */
  calendar: 'jalali' | 'gregorian';
  thisDeviceId: string | null;
  notify: NotifySettings;
  /**
   * Sync server the browser extensions report to (empty = the project's default); `key` is null until sync is turned on.
   * `ignored` lists emails the extensions report but the user does not want offered as new accounts.
   */
  sync: { url: string; key: string | null; ignored?: string[] };
  /** Minutes between automatic readings of accounts signed in inside the app (see src-tauri/src/claude.rs); 0 = only when asked. Default 30. */
  directEveryMinutes?: number;
}

export interface Database {
  version: 1;
  devices: Device[];
  accounts: Account[];
  usage: UsageEntry[];
  settings: Settings;
  /** Keys of notifications already shown, so each one fires only once. */
  notified: string[];
}

/** The project's own Cloudflare Worker (see sync/). */
export const DEFAULT_SYNC_URL = 'https://didebaan-sync.yaghobian.workers.dev';

export const emptyDatabase = (): Database => ({
  version: 1,
  devices: [],
  accounts: [],
  usage: [],
  settings: { warnAt: 85, calendar: 'jalali', thisDeviceId: null, notify: { limit: true, reset: true, renewal: true }, sync: { url: '', key: null } },
  notified: [],
});
