import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { linkAccount, readDirectNow, unlinkAccount, useDirectState } from '../lib/direct';
import { isTauri } from '../lib/storage';
import { WEEKDAY_NAMES, WEEK_ORDER, formatDate, formatTime, ymd } from '../lib/jalali';
import { cleanProjects, deleteAccount, newId, saveAccount, updateSettings, useDb } from '../lib/store';
import { nextReset, type Schedule } from '../lib/time';
import { PLANS, type Account, type Plan, type WeeklyLimit, type Weekday } from '../lib/types';
import { DatePicker } from './DatePicker';
import { Icon } from './Icon';
import { ProjectsInput } from './ProjectInput';
import { Select } from './Select';
import { toneStyle } from './UsageMeter';
import { TimePicker } from './TimePicker';
import { Ago, ConfirmDelete, M, Modal, Segmented } from './ui';

export function blankAccount(): Account {
  const now = new Date();
  const limit: WeeklyLimit = { usedPct: 0, resetWeekday: now.getDay() as Weekday, resetTime: formatTime(now), updatedAt: null };
  return {
    id: newId(),
    label: '',
    email: '',
    projects: [],
    plan: 'Max 5x',
    active: true,
    deviceIds: [],
    total: limit,
    fable: { ...limit },
    fableSameReset: true,
    renewalDate: null,
    remindDaysBefore: 3,
    note: '',
    createdAt: now.toISOString(),
  };
}

function LimitSection({
  title,
  icon,
  limit,
  warnAt,
  onChange,
  schedule,
  same,
  onSame,
  calendar,
}: {
  calendar: 'jalali' | 'gregorian';
  title: ReactNode;
  icon: ReactNode;
  limit: WeeklyLimit;
  warnAt: number;
  onChange: (l: WeeklyLimit) => void;
  schedule: Schedule;
  same?: boolean;
  onSame?: (v: boolean) => void;
}) {
  const id = useState(() => newId())[0];
  const next = nextReset(schedule, new Date());
  const setPct = (v: number) => onChange({ ...limit, usedPct: Math.max(0, Math.min(100, Math.round(v) || 0)) });
  return (
    <section className="limit-section">
      <div className="row-between">
        <h3 className="row gap-8">
          <span className="meter-icon" style={toneStyle(limit.usedPct)}>
            {icon}
          </span>
          {title}
        </h3>
        {limit.usedPct >= warnAt && <span className="tag danger">نزدیک سقف</span>}
      </div>

      <div className="stack-8">
        <div className="row-between baseline">
          <label htmlFor={`${id}-range`} className="field-label">
            میزان پر شده
          </label>
          <span className="row baseline gap-6 small muted">
            <input
              aria-label="درصد پر شده"
              className="input pct-input mono"
              dir="ltr"
              type="number"
              min={0}
              max={100}
              value={limit.usedPct}
              onChange={(e) => setPct(Number(e.target.value))}
            />
            <M>%</M> · <M>{100 - limit.usedPct}%</M> آزاد
          </span>
        </div>
        <input
          id={`${id}-range`}
          type="range"
          min={0}
          max={100}
          value={limit.usedPct}
          onChange={(e) => setPct(Number(e.target.value))}
          className="range toned"
          style={{ ...toneStyle(limit.usedPct), '--pct': `${limit.usedPct}%` } as CSSProperties}
        />
      </div>

      {onSame && (
        <label className="check-row">
          <input type="checkbox" checked={same} onChange={(e) => onSame(e.target.checked)} />
          زمان ریستش همان زمان ریست لیمیت کل است
        </label>
      )}

      {!same && (
        <div className="stack-12">
          <span className="field-label">روز ریست هفتگی</span>
          <div className="row wrap gap-6">
            {WEEK_ORDER.map((d) => (
              <button
                key={d}
                type="button"
                className="day"
                aria-pressed={limit.resetWeekday === d}
                onClick={() => onChange({ ...limit, resetWeekday: d })}
              >
                {WEEKDAY_NAMES[d]}
              </button>
            ))}
          </div>
          <span className="field-label">ساعت ریست</span>
          <TimePicker label="ساعت ریست هفتگی" value={limit.resetTime} onChange={(resetTime) => onChange({ ...limit, resetTime })} />
        </div>
      )}

      <div className="hint">
        <Icon name="refresh" size={16} />
        <span>
          ریست بعدی: {WEEKDAY_NAMES[next.getDay()]} <M>{formatDate(ymd(next), calendar)}</M> ساعت <M>{formatTime(next)}</M> — بعد از آن درصد خودکار صفر می‌شود.
        </span>
      </div>
    </section>
  );
}

const DIRECT_ERRORS: Record<string, string> = {
  'not-logged-in': 'نشست این اکانت تمام شده؛ دوباره وارد شو.',
  timeout: 'آخرین بار claude.ai جواب نداد؛ دفعه‌ی بعد دوباره امتحان می‌شود.',
  'no-email': 'ایمیل این اکانت پیدا نشد؛ ایمیل را بالا بنویس و دوباره وارد شو.',
};

/** Sign this account in to claude.ai inside Didebaan, so its usage is read without a browser. */
function DirectSection({ account }: { account: Account | undefined }) {
  const direct = useDirectState();
  if (!isTauri()) return null;
  const link = account?.direct;
  const message = account ? direct.messages[account.id] : '';
  return (
    <section className="direct-section">
      <div className="stack-2 grow min0">
        <h3>
          خواندن مستقیم از <M>claude.ai</M>
        </h3>
        {!account ? (
          <span className="muted xsmall">اول اکانت را ذخیره کن؛ بعد از همین‌جا می‌توانی واردش شوی.</span>
        ) : !link ? (
          <span className="muted xsmall">یک بار همین‌جا وارد این اکانت شو تا دیده‌بان هر نیم ساعت خودش مصرف را بخواند؛ بدون Chrome و افزونه.</span>
        ) : link.error ? (
          <span className="warn-text xsmall">{DIRECT_ERRORS[link.error.split(' ')[0]] ?? `آخرین خواندن ناموفق بود (${link.error}).`}</span>
        ) : (
          <span className="muted xsmall">
            وصل است{link.checkedAt && <> · آخرین خواندن <Ago iso={link.checkedAt} now={new Date()} /></>}
          </span>
        )}
        {message && <span className="error xsmall">{message}</span>}
      </div>
      {account && (
        <div className="row gap-6">
          {link && link.error !== 'not-logged-in' && (
            <button type="button" className="btn" disabled={direct.busy} onClick={() => readDirectNow(account.id)}>
              <span className={direct.busy ? 'spin' : undefined}>
                <Icon name="refresh" size={14} />
              </span>
              {link.error ? 'دوباره بخوان' : 'خواندن الان'}
            </button>
          )}
          {(!link || link.error === 'not-logged-in') && (
            <button type="button" className="btn primary" onClick={() => linkAccount(account.id)}>
              {link ? 'ورود دوباره' : 'ورود به claude.ai'}
            </button>
          )}
          {link && (
            <button type="button" className="btn ghost" onClick={() => unlinkAccount(account.id)}>
              قطع اتصال
            </button>
          )}
        </div>
      )}
    </section>
  );
}

export function AccountEditor({ accountId, onClose }: { accountId: string | null; onClose: () => void }) {
  const db = useDb();
  const existing = accountId ? db.accounts.find((a) => a.id === accountId) : undefined;
  const [draft, setDraft] = useState<Account>(() => existing ?? blankAccount());
  const [error, setError] = useState<string | null>(null);
  const [armed, setArmed] = useState(false);
  const set = (patch: Partial<Account>) => setDraft((d) => ({ ...d, ...patch }));
  // A project name typed but not yet added still counts when saving.
  const [projectText, setProjectText] = useState('');

  // Signing in from this dialog can fill in the account's email while the form is open.
  const savedEmail = existing?.email ?? '';
  useEffect(() => {
    if (savedEmail) setDraft((d) => (d.email.trim() ? d : { ...d, email: savedEmail }));
  }, [savedEmail]);
  // …and the renewal date, which the reading takes from the Billing page.
  const savedRenewal = existing?.renewalDate ?? null;
  useEffect(() => {
    if (savedRenewal) setDraft((d) => (d.renewalDate === savedRenewal ? d : { ...d, renewalDate: savedRenewal }));
  }, [savedRenewal]);

  const calendar = db.settings.calendar;

  const fableSchedule: Schedule = draft.fableSameReset
    ? { weekday: draft.total.resetWeekday, time: draft.total.resetTime }
    : { weekday: draft.fable.resetWeekday, time: draft.fable.resetTime };

  const save = () => {
    if (!draft.label.trim()) return setError('یک نام نمایشی برای اکانت بنویس.');
    const fable = draft.fableSameReset ? { ...draft.fable, resetWeekday: draft.total.resetWeekday, resetTime: draft.total.resetTime } : draft.fable;
    saveAccount({ ...draft, label: draft.label.trim(), email: draft.email.trim(), projects: cleanProjects([...draft.projects, projectText]), fable });
    onClose();
  };

  const toggleDevice = (id: string) =>
    set({ deviceIds: draft.deviceIds.includes(id) ? draft.deviceIds.filter((x) => x !== id) : [...draft.deviceIds, id] });

  const lastUpdate = existing?.total.updatedAt ? new Date(existing.total.updatedAt) : null;

  return (
    <Modal
      title={existing ? 'ویرایش اکانت' : 'اکانت جدید'}
      subtitle={
        lastUpdate ? (
          <>
            آخرین به‌روزرسانی مصرف: <M>{formatDate(ymd(lastUpdate), calendar)}</M> ساعت <M>{formatTime(lastUpdate)}</M>
          </>
        ) : undefined
      }
      onClose={onClose}
      footer={
        <>
          {existing ? (
            <ConfirmDelete
              label="حذف اکانت"
              armed={armed}
              setArmed={setArmed}
              onConfirm={() => {
                if (existing.direct) void unlinkAccount(existing.id);
                deleteAccount(existing.id);
                onClose();
              }}
            />
          ) : (
            <span />
          )}
          <div className="row gap-10">
            {error && <span className="error small">{error}</span>}
            <button type="button" className="btn" onClick={onClose}>
              انصراف
            </button>
            <button type="button" className="btn primary" onClick={save}>
              ذخیره
            </button>
          </div>
        </>
      }
    >
      <section className="stack-16">
        <h3>مشخصات</h3>
        <div className="grid-2">
          <label className="field">
            <span className="field-label">نام نمایشی</span>
            <input className="input" value={draft.label} onChange={(e) => set({ label: e.target.value })} placeholder="مثلاً اکانت اصلی" />
          </label>
          <label className="field">
            <span className="field-label">ایمیل اکانت کلاد</span>
            <input className="input mono ltr" dir="ltr" type="email" value={draft.email} onChange={(e) => set({ email: e.target.value })} placeholder="name@example.com" />
          </label>
        </div>
        <ProjectsInput
          value={draft.projects}
          onChange={(projects) => set({ projects })}
          text={projectText}
          onText={setProjectText}
          placeholder="این اکانت درگیر چه پروژه‌هایی است؟ مثلاً پروژه میرزا"
        />
        <div className="row-between wrap gap-16 end">
          <div className="stack-6">
            <span className="field-label">پلن</span>
            <Segmented<Plan> label="پلن" mono value={draft.plan} onChange={(plan) => set({ plan })} options={PLANS.map((p) => ({ value: p, label: p }))} />
          </div>
          <div className="row gap-12">
            <div className="stack-0 align-end">
              <span className="field-label">{draft.active ? 'فعال' : 'غیرفعال'}</span>
              <span className="muted xsmall">{draft.active ? 'مصرف و ریست دنبال می‌شود' : 'از پیشنهادها و آمار کنار گذاشته می‌شود'}</span>
            </div>
            <button type="button" role="switch" aria-checked={draft.active} aria-label="وضعیت اکانت" className="switch" onClick={() => set({ active: !draft.active })}>
              <span />
            </button>
          </div>
        </div>
      </section>

      <section className="stack-12">
        <div className="stack-2">
          <h3>دستگاه‌ها</h3>
          <span className="muted small">این اکانت روی کدام دستگاه‌ها لاگین است؟ چندتا را می‌توانی انتخاب کنی.</span>
        </div>
        <div className="row wrap gap-8">
          {db.devices.length === 0 && <span className="muted small">هنوز دستگاهی ثبت نکرده‌ای — از صفحه‌ی دستگاه‌ها اضافه کن.</span>}
          {db.devices.map((d) => (
            <button key={d.id} type="button" className="device-toggle" aria-pressed={draft.deviceIds.includes(d.id)} onClick={() => toggleDevice(d.id)}>
              <span className="box">
                <Icon name="check" size={12} stroke={3} />
              </span>
              <M>{d.name}</M>
            </button>
          ))}
        </div>
      </section>

      <DirectSection account={existing} />

      <div className="limit-grid">
        <LimitSection
          title="لیمیت هفتگی کل"
          icon={<Icon name="layers" size={14} />}
          limit={draft.total}
          calendar={calendar}
          warnAt={db.settings.warnAt}
          onChange={(total) => set({ total })}
          schedule={{ weekday: draft.total.resetWeekday, time: draft.total.resetTime }}
        />
        <LimitSection
          title={
            <>
              لیمیت هفتگی <M>Fable</M>
            </>
          }
          icon={<Icon name="sparkle" size={14} />}
          limit={draft.fable}
          calendar={calendar}
          warnAt={db.settings.warnAt}
          onChange={(fable) => set({ fable })}
          schedule={fableSchedule}
          same={draft.fableSameReset}
          onSame={(fableSameReset) =>
            set({ fableSameReset, fable: fableSameReset ? draft.fable : { ...draft.fable, resetWeekday: draft.total.resetWeekday, resetTime: draft.total.resetTime } })
          }
        />
      </div>

      <section className="stack-14">
        <h3>تمدید اشتراک</h3>
        <div className="grid-2">
          <div className="field">
            <span className="field-label">تاریخ تمدید</span>
            <DatePicker
              label="تاریخ تمدید"
              value={draft.renewalDate}
              onChange={(renewalDate) => set({ renewalDate })}
              calendar={calendar}
              onCalendarChange={(c) => updateSettings({ calendar: c })}
            />
          </div>
          <div className="field">
            <span className="field-label">یادآوری</span>
            <Select<number>
              label="یادآوری تمدید"
              value={draft.remindDaysBefore}
              onChange={(remindDaysBefore) => set({ remindDaysBefore })}
              options={[
                { value: 1, label: 'یک روز قبل' },
                { value: 3, label: 'سه روز قبل' },
                { value: 7, label: 'یک هفته قبل' },
                { value: 0, label: 'بدون یادآوری' },
              ]}
            />
          </div>
        </div>
        <label className="field">
          <span className="field-label">یادداشت</span>
          <textarea className="input" rows={2} value={draft.note} onChange={(e) => set({ note: e.target.value })} />
        </label>
      </section>
    </Modal>
  );
}
