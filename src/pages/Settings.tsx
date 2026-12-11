import { useEffect, useRef, useState } from 'react';
import { Select } from '../components/Select';
import { M, Segmented } from '../components/ui';
import { Icon } from '../components/Icon';
import { ymd } from '../lib/jalali';
import { sendNotification } from '../lib/notify';
import { checkForUpdate, installUpdate, useUpdateState } from '../lib/updater';
import { disableSync, enableSync, ignoreEmail, pairingCode, restoreIgnored, syncNow, useSyncState, visibleUnmatched } from '../lib/sync';
import { blankAccount } from '../components/AccountEditor';
import { Ago } from '../components/ui';
import { getDb, normalize, replaceDatabase, saveAccount, updateNotifySettings, updateSettings, useDb } from '../lib/store';
import { useNow } from '../lib/useNow';
import { linkAccount, readDirectNow, useDirectState } from '../lib/direct';
import { dataDir, exportBackup, isTauri } from '../lib/storage';

export function Settings() {
  const db = useDb();
  const [dir, setDir] = useState<string | null>(null);
  const [message, setMessage] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [pendingImport, setPendingImport] = useState<ReturnType<typeof normalize> | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [autostart, setAutostart] = useState<boolean | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const update = useUpdateState();
  const sync = useSyncState();
  const now = useNow();
  const code = pairingCode(db.settings);
  const unmatched = visibleUnmatched(sync.unmatched, db.settings);
  const ignored = sync.unmatched.length - unmatched.length;
  const [copied, setCopied] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const desktop = isTauri();
  const direct = useDirectState();

  useEffect(() => {
    dataDir().then(setDir).catch(() => setDir(null));
    if (desktop) {
      import('@tauri-apps/api/app')
        .then((m) => m.getVersion())
        .then(setVersion)
        .catch(() => setVersion(null));
      import('@tauri-apps/plugin-autostart')
        .then((m) => m.isEnabled())
        .then(setAutostart)
        .catch(() => setAutostart(null));
    }
  }, [desktop]);

  const toggleAutostart = async (on: boolean) => {
    try {
      const m = await import('@tauri-apps/plugin-autostart');
      await (on ? m.enable() : m.disable());
      setAutostart(await m.isEnabled());
    } catch (e) {
      setMessage({ kind: 'error', text: `تنظیم اجرای خودکار نشد: ${String(e)}` });
    }
  };

  const testNotification = async () => {
    const ok = await sendNotification('دیده‌بان', 'نوتیفیکیشن‌ها درست کار می‌کنند.');
    if (!ok) setMessage({ kind: 'error', text: 'اجازه‌ی نوتیفیکیشن داده نشده. از System Settings › Notifications › Didebaan روشنش کن.' });
  };

  const doExport = async () => {
    try {
      const where = await exportBackup(JSON.stringify(getDb(), null, 2), `didebaan-backup-${ymd(new Date())}.json`);
      setMessage({ kind: 'ok', text: `پشتیبان ذخیره شد: ${where}` });
    } catch (e) {
      setMessage({ kind: 'error', text: `ذخیره‌ی پشتیبان نشد: ${String(e)}` });
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const parsed = normalize(JSON.parse(await file.text()));
      setPendingImport(parsed);
      setMessage(null);
    } catch {
      setMessage({ kind: 'error', text: 'این فایل پشتیبان معتبر دیده‌بان نیست.' });
    } finally {
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  return (
    <div className="page">
      <header className="page-head" data-tauri-drag-region>
        <div className="stack-2">
          <h1>تنظیمات</h1>
        </div>
      </header>

      <section className="card settings-section">
        <h2 className="section-title">همگام‌سازی خودکار مصرف</h2>
        <p className="muted small">
          افزونه‌ی <strong>دیده‌بان همراه</strong> روی Chrome هر لپ‌تاپ، هر دو ساعت مصرف سشن ۵ ساعته، هفتگی و <M>Fable</M> اکانتی را که در claude.ai وارد است
          می‌خواند و می‌فرستد؛ دیده‌بان هر چند دقیقه آن را می‌گیرد و کارت اکانتی را که همان ایمیل را دارد به‌روز می‌کند.
        </p>
        {!code ? (
          <div className="row">
            <button type="button" className="btn primary" onClick={enableSync}>
              <Icon name="refresh" size={16} />
              فعال‌سازی همگام‌سازی
            </button>
          </div>
        ) : (
          <>
            <div className="stack-6">
              <span className="field-label">کد اتصال — در پنجره‌ی افزونه روی هر لپ‌تاپ بچسبان</span>
              <div className="row gap-8">
                <input className="input mono ltr grow" dir="ltr" readOnly value={code} onFocus={(e) => e.currentTarget.select()} aria-label="کد اتصال" />
                <button
                  type="button"
                  className="btn"
                  onClick={async () => {
                    await navigator.clipboard.writeText(code);
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  }}
                >
                  {copied ? 'کپی شد' : 'کپی'}
                </button>
              </div>
              <span className="xsmall muted">این کد مثل رمز است؛ فقط روی دستگاه‌های خودت استفاده‌اش کن.</span>
            </div>
            <div className="row-between wrap gap-12">
              <span className="small">
                {sync.error ? (
                  <span className="error">آخرین تلاش ناموفق بود ({sync.error}).</span>
                ) : sync.lastSyncAt ? (
                  <>
                    آخرین همگام‌سازی: <Ago iso={sync.lastSyncAt} now={now} />
                  </>
                ) : (
                  'هنوز همگام نشده'
                )}
              </span>
              <div className="row gap-8">
                <button type="button" className="btn" disabled={sync.busy} onClick={() => syncNow()}>
                  <span className={sync.busy ? 'spin' : undefined}>
                    <Icon name="refresh" size={16} />
                  </span>
                  {sync.busy ? 'در حال همگام‌سازی…' : 'همگام‌سازی الان'}
                </button>
                {confirmOff ? (
                  <button
                    type="button"
                    className="btn danger"
                    onClick={() => {
                      disableSync();
                      setConfirmOff(false);
                    }}
                  >
                    مطمئنم، خاموش کن
                  </button>
                ) : (
                  <button type="button" className="btn ghost" onClick={() => setConfirmOff(true)}>
                    خاموش کردن
                  </button>
                )}
              </div>
            </div>
            {confirmOff && <p className="xsmall muted">با خاموش کردن، این کد باطل می‌شود و بعداً باید کد تازه را دوباره در همه‌ی افزونه‌ها بچسبانی.</p>}
            {unmatched.length > 0 && (
              <div className="stack-8">
                <span className="field-label">این اکانت‌ها در افزونه هستند ولی در دیده‌بان نه:</span>
                <div className="unmatched-list">
                  {unmatched.map((r) => (
                    <div key={r.email} className="row-between gap-8 unmatched">
                      <span className="small ellipsis" title={r.email}>
                        <M>{r.email}</M>
                        {r.device && <span className="muted"> · از <M>{r.device}</M></span>}
                      </span>
                      <span className="row gap-4">
                        <button
                          type="button"
                          className="btn sm"
                          onClick={() => {
                            saveAccount({ ...blankAccount(), label: r.email.split('@')[0], email: r.email });
                            syncNow();
                          }}
                        >
                          <Icon name="plus" size={13} />
                          افزودن
                        </button>
                        <button type="button" className="btn sm ghost" aria-label={`حذف ${r.email} از این فهرست`} title="حذف از این فهرست" onClick={() => ignoreEmail(r.email)}>
                          <Icon name="trash" size={14} />
                        </button>
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {ignored > 0 && (
              <span className="xsmall muted">
                <M>{ignored}</M> اکانت را از این فهرست حذف کرده‌ای.{' '}
                <button type="button" className="link-btn" onClick={restoreIgnored}>
                  برگرداندن
                </button>
              </span>
            )}
          </>
        )}
      </section>

      {desktop && db.accounts.some((a) => a.direct) && (
        <section className="card settings-section">
          <h2 className="section-title">خواندن مستقیم از claude.ai</h2>
          <div className="row-between wrap gap-16">
            <span className="muted small">
              اکانت‌هایی که داخل دیده‌بان واردشان شده‌ای هر چند وقت یک بار خودکار خوانده شوند؟ همیشه یکی‌یکی و با فاصله خوانده می‌شوند؛ دکمه‌ی
              «همگام‌سازی» داشبورد هر وقت بخواهی کار می‌کند.
            </span>
            <Segmented<string>
              label="فاصله‌ی خواندن خودکار"
              value={String(db.settings.directEveryMinutes ?? 30)}
              onChange={(v) => updateSettings({ directEveryMinutes: Number(v) })}
              options={[
                { value: '30', label: 'نیم ساعت' },
                { value: '60', label: '۱ ساعت' },
                { value: '120', label: '۲ ساعت' },
                { value: '240', label: '۴ ساعت' },
                { value: '0', label: 'فقط دستی' },
              ]}
            />
          </div>
          <ul className="direct-list">
            {db.accounts
              .filter((a) => a.direct)
              .map((a) => {
                const link = a.direct!;
                const expired = link.error === 'not-logged-in';
                const reading = direct.current === a.id;
                return (
                  <li key={a.id}>
                    <span className="ellipsis grow">{a.label}</span>
                    <span className={`xsmall ${link.error ? 'warn-text' : 'muted'}`} title={link.error ?? undefined}>
                      {reading ? (
                        'در حال خواندن…'
                      ) : direct.queue.includes(a.id) ? (
                        'در صف'
                      ) : !a.active ? (
                        'غیرفعال'
                      ) : expired ? (
                        'نشست تمام شده'
                      ) : link.error ? (
                        `خوانده نشد (${link.error})`
                      ) : link.checkedAt ? (
                        <Ago iso={link.checkedAt} now={now} />
                      ) : (
                        'هنوز خوانده نشده'
                      )}
                    </span>
                    <button
                      type="button"
                      className="btn sm"
                      disabled={!expired && direct.busy}
                      onClick={() => (expired ? linkAccount(a.id) : readDirectNow(a.id))}
                    >
                      <span className={reading ? 'spin' : undefined}>
                        <Icon name="refresh" size={13} />
                      </span>
                      {expired ? 'ورود دوباره' : link.error ? 'دوباره' : 'خواندن'}
                    </button>
                  </li>
                );
              })}
          </ul>
        </section>
      )}

      <section className="card settings-section">
        <h2 className="section-title">تقویم</h2>
        <div className="row-between wrap gap-16">
          <span className="muted small">تاریخ‌ها با کدام تقویم نشان داده شوند؟ در تاریخ‌انتخاب‌گر هم می‌شود عوضش کرد.</span>
          <Segmented<'jalali' | 'gregorian'>
            label="تقویم"
            value={db.settings.calendar}
            onChange={(calendar) => updateSettings({ calendar })}
            options={[
              { value: 'jalali', label: 'شمسی' },
              { value: 'gregorian', label: 'میلادی' },
            ]}
          />
        </div>
      </section>

      <section className="card settings-section">
        <h2 className="section-title">هشدارها</h2>
        <label className="row-between gap-16">
          <span className="stack-2">
            <span className="field-label">آستانه‌ی «نزدیک سقف»</span>
            <span className="muted xsmall">وقتی مصرف یک لیمیت به این درصد برسد، کارت اکانت برچسب هشدار می‌گیرد.</span>
          </span>
          <span className="row gap-6">
            <input
              className="input pct-input mono"
              dir="ltr"
              type="number"
              min={50}
              max={100}
              value={db.settings.warnAt}
              onChange={(e) => updateSettings({ warnAt: Math.max(1, Math.min(100, Number(e.target.value) || 85)) })}
            />
            <M>%</M>
          </span>
        </label>
      </section>

      <section className="card settings-section">
        <h2 className="section-title">نوتیفیکیشن‌ها</h2>
        <div className="stack-0">
          <label className="check-row">
            <input type="checkbox" checked={db.settings.notify.limit} onChange={(e) => updateNotifySettings({ limit: e.target.checked })} />
            وقتی یکی از لیمیت‌ها به آستانه‌ی «نزدیک سقف» برسد
          </label>
          <label className="check-row">
            <input type="checkbox" checked={db.settings.notify.reset} onChange={(e) => updateNotifySettings({ reset: e.target.checked })} />
            وقتی لیمیت هفتگی یک اکانت ریست شود
          </label>
          <label className="check-row">
            <input type="checkbox" checked={db.settings.notify.renewal} onChange={(e) => updateNotifySettings({ renewal: e.target.checked })} />
            یادآوری تمدید اشتراک (چند روز قبلش را در فرم هر اکانت انتخاب کن)
          </label>
        </div>
        {desktop ? (
          <div className="row">
            <button type="button" className="btn" onClick={testNotification}>
              ارسال یک نوتیفیکیشن آزمایشی
            </button>
          </div>
        ) : (
          <p className="muted xsmall">نوتیفیکیشن‌ها فقط در نسخه‌ی دسکتاپ فرستاده می‌شوند.</p>
        )}
      </section>

      {desktop && (
        <section className="card settings-section">
          <h2 className="section-title">به‌روزرسانی</h2>
          <div className="row-between wrap gap-12">
            <span className="small">
              نسخه‌ی نصب‌شده: <M>{version ?? '—'}</M>
            </span>
            {update.status === 'available' ? (
              <button type="button" className="btn primary" onClick={installUpdate}>
                نصب نسخه‌ی <M>{update.version}</M>
              </button>
            ) : (
              <button type="button" className="btn" disabled={update.status === 'checking' || update.status === 'downloading'} onClick={() => checkForUpdate()}>
                <span className={update.status === 'checking' ? 'spin' : undefined}>
                  <Icon name="refresh" size={16} />
                </span>
                بررسی نسخه‌ی جدید
              </button>
            )}
          </div>
          <p className="muted xsmall">
            {update.status === 'checking' && 'در حال بررسی…'}
            {update.status === 'none' && 'نسخه‌ی نصب‌شده جدیدترین است.'}
            {update.status === 'downloading' && 'در حال دانلود نسخه‌ی جدید؛ بعد از نصب، اپ خودش دوباره باز می‌شود.'}
            {update.status === 'error' && <span className="error">بررسی نشد. اتصال اینترنت را چک کن و دوباره امتحان کن.</span>}
            {(update.status === 'idle' || update.status === 'available') &&
              'دیده‌بان هر چند ساعت خودش نسخه‌ی جدید را بررسی می‌کند و اگر آماده باشد خبرت می‌کند.'}
          </p>
        </section>
      )}

      {desktop && (
        <section className="card settings-section">
          <h2 className="section-title">اجرا</h2>
          <label className="check-row">
            <input type="checkbox" checked={!!autostart} disabled={autostart === null} onChange={(e) => toggleAutostart(e.target.checked)} />
            با روشن شدن مک، دیده‌بان بی‌صدا در منوبار اجرا شود
          </label>
          <p className="muted xsmall">
            بستن پنجره، اپ را نمی‌بندد؛ دیده‌بان در منوبار می‌ماند تا یادآوری‌ها برسند. برای خروج کامل از منوی آیکون منوبار «خروج» را بزن یا <M>⌘Q</M>.
          </p>
        </section>
      )}

      <section className="card settings-section">
        <h2 className="section-title">این دستگاه</h2>
        <label className="row-between gap-16">
          <span className="muted small">دیده‌بان الان روی کدام دستگاه باز است؟</span>
          <Select<string>
            label="این دستگاه"
            value={db.settings.thisDeviceId ?? ''}
            onChange={(v) => updateSettings({ thisDeviceId: v || null })}
            options={[{ value: '', label: 'انتخاب نشده' }, ...db.devices.map((d) => ({ value: d.id, label: <M>{d.name}</M> }))]}
          />
        </label>
      </section>

      <section className="card settings-section">
        <h2 className="section-title">پشتیبان‌گیری</h2>
        <p className="muted small">
          همه‌ی داده‌ها فقط روی همین مک ذخیره می‌شوند
          {dir && (
            <>
              {' '}
              در <M>{dir}</M>
            </>
          )}
          . با هر ذخیره، نسخه‌ی قبلی هم کنارش نگه داشته می‌شود.
        </p>
        <div className="row wrap gap-10">
          <button type="button" className="btn" onClick={doExport}>
            <Icon name="download" size={16} />
            ذخیره‌ی پشتیبان در Downloads
          </button>
          <button type="button" className="btn" onClick={() => fileRef.current?.click()}>
            <Icon name="upload" size={16} />
            بازگردانی از فایل پشتیبان
          </button>
          <input ref={fileRef} type="file" accept="application/json,.json" hidden onChange={(e) => onFile(e.target.files?.[0])} />
        </div>
        {pendingImport && (
          <div className="confirm-box">
            <span>
              این فایل <M>{pendingImport.accounts.length}</M> اکانت و <M>{pendingImport.devices.length}</M> دستگاه دارد و جای همه‌ی داده‌های فعلی را می‌گیرد.
            </span>
            <div className="row gap-8">
              <button
                type="button"
                className="btn danger"
                onClick={() => {
                  replaceDatabase(pendingImport);
                  setPendingImport(null);
                  setMessage({ kind: 'ok', text: 'داده‌ها از فایل پشتیبان بازگردانی شد.' });
                }}
              >
                جایگزین کن
              </button>
              <button type="button" className="btn ghost" onClick={() => setPendingImport(null)}>
                انصراف
              </button>
            </div>
          </div>
        )}
        {message && <p className={`small ${message.kind === 'error' ? 'error' : 'ok'}`}>{message.text}</p>}
      </section>
    </div>
  );
}
