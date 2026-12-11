import { useMemo, useState } from 'react';
import { AccountCard } from '../components/AccountCard';
import { Icon } from '../components/Icon';
import { ProjectsManager } from '../components/ProjectInput';
import { Ago, Countdown, M, Segmented } from '../components/ui';
import { readDirectNow, stopDirect, useDirectState } from '../lib/direct';
import { syncNow, useSyncState } from '../lib/sync';
import { WEEKDAY_NAMES, formatDate, formatTime, ymd } from '../lib/jalali';
import { allProjects, replaceDatabase, newId, useDb } from '../lib/store';
import { ALL_PROJECTS, NO_PROJECT, inProject } from '../lib/projects';
import { Select } from '../components/Select';
import { sampleDatabase } from '../lib/sample';
import { daysUntil, nextReset, scheduleOf } from '../lib/time';
import type { Account } from '../lib/types';
import { useNow } from '../lib/useNow';

type Filter = 'all' | 'active' | 'inactive';
type Sort = 'reset' | 'free' | 'renew' | 'name';

/**
 * Reads every account now (extension reports and accounts signed in here). Signed-in accounts are
 * read one after another; meanwhile the button names the one being read and stops the run when clicked.
 */
function SyncButton({ now, server }: { now: Date; server: boolean }) {
  const sync = useSyncState();
  const direct = useDirectState();
  const db = useDb();
  const error = server ? sync.error : null;
  const run = direct.progress;
  const reading = direct.current ? db.accounts.find((a) => a.id === direct.current)?.label : null;
  const last = direct.summary;
  return (
    <>
      <button
        type="button"
        className={`sync-btn ${error ? 'failed' : ''}`}
        onClick={() => {
          if (direct.busy) return stopDirect();
          if (server) syncNow();
          readDirectNow();
        }}
        disabled={(sync.busy && !direct.busy) || direct.stopping}
        title={direct.busy ? 'اکانت‌ها یکی‌یکی و با فاصله خوانده می‌شوند. برای توقف کلیک کن.' : error ? `آخرین تلاش ناموفق بود: ${error}` : 'گرفتن آخرین عددها'}
      >
        <span className={sync.busy || direct.busy ? 'spin' : undefined}>
          <Icon name="refresh" size={13} />
        </span>
        {direct.busy && run ? (
          <>
            {direct.stopping ? 'در حال توقف…' : reading ? <span className="ellipsis reading-name">{reading}</span> : 'مکث کوتاه…'}
            <M className="count">
              {Math.min(run.done + 1, run.total)}/{run.total}
            </M>
            {!direct.stopping && <span className="stop">توقف</span>}
          </>
        ) : sync.busy ? (
          'در حال همگام‌سازی…'
        ) : error ? (
          'همگام نشد؛ دوباره'
        ) : server && sync.lastSyncAt ? (
          <>
            همگام‌سازی · <Ago iso={sync.lastSyncAt} now={now} />
          </>
        ) : (
          'همگام‌سازی'
        )}
      </button>
      {!direct.busy && last && (
        <span className={`xsmall ${last.failed ? 'warn-text' : 'muted'}`} role="status">
          {last.ok + last.failed === 0
            ? 'همه همین چند دقیقه‌ی پیش خوانده شده‌اند'
            : `${last.ok} اکانت خوانده شد${last.failed ? ` · ${last.failed} ناموفق` : ''}${last.stopped ? ' · متوقف شد' : ''}`}
        </span>
      )}
    </>
  );
}

export function Dashboard({ onEdit, onNew }: { onEdit: (id: string) => void; onNew: () => void }) {
  const db = useDb();
  const now = useNow();
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('reset');
  const [query, setQuery] = useState('');
  const [project, setProject] = useState(ALL_PROJECTS);
  const [managing, setManaging] = useState(false);

  const devices = useMemo(() => new Map(db.devices.map((d) => [d.id, d])), [db.devices]);
  const active = db.accounts.filter((a) => a.active);

  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const resetAt = (a: Account) => (a.active ? nextReset(scheduleOf(a, 'total'), now).getTime() : Infinity);
    const keys: Record<Exclude<Sort, 'name'>, (a: Account) => number> = {
      reset: resetAt,
      free: (a) => (a.active ? a.total.usedPct : Infinity),
      renew: (a) => (a.renewalDate ? daysUntil(a.renewalDate, now) : Infinity),
    };
    return db.accounts
      .filter((a) => filter === 'all' || (filter === 'active') === a.active)
      .filter((a) => inProject(a, project, devices))
      .filter(
        (a) =>
          !q ||
          a.label.toLowerCase().includes(q) ||
          a.email.toLowerCase().includes(q) ||
          a.projects.some((p) => p.toLowerCase().includes(q)) ||
          a.deviceIds.some((id) => {
            const d = devices.get(id);
            return !!d && (d.name.toLowerCase().includes(q) || d.project.toLowerCase().includes(q));
          }),
      )
      .sort(sort === 'name' ? (x, y) => x.label.localeCompare(y.label, 'fa') : (x, y) => keys[sort](x) - keys[sort](y));
  }, [db.accounts, devices, filter, sort, query, project, now]);

  const projectOptions = [
    { value: ALL_PROJECTS, label: 'همه‌ی پروژه‌ها', hint: <M>{db.accounts.length}</M> },
    ...allProjects(db).map((p) => ({ value: p, label: p, hint: <M>{db.accounts.filter((a) => inProject(a, p, devices)).length}</M> })),
    { value: NO_PROJECT, label: 'بدون پروژه', hint: <M>{db.accounts.filter((a) => inProject(a, NO_PROJECT, devices)).length}</M> },
  ];

  const soonestReset = active
    .map((a) => ({ a, at: nextReset(scheduleOf(a, 'total'), now) }))
    .sort((x, y) => x.at.getTime() - y.at.getTime())[0];
  const soonestRenewal = active
    .filter((a) => a.renewalDate && daysUntil(a.renewalDate, now) >= 0)
    .sort((x, y) => daysUntil(x.renewalDate!, now) - daysUntil(y.renewalDate!, now))[0];
  const multiDevice = db.accounts.filter((a) => a.deviceIds.length > 1).length;
  const renewDays = soonestRenewal ? daysUntil(soonestRenewal.renewalDate!, now) : null;

  return (
    <div className="page">
      <header className="page-head" data-tauri-drag-region>
        <div className="stack-2">
          <h1>داشبورد</h1>
          <div className="muted small">
            {WEEKDAY_NAMES[now.getDay()]} · <M>{formatDate(ymd(now), db.settings.calendar)}</M> · <M>{formatTime(now)}</M>
          </div>
        </div>
        <div className="row wrap gap-10">
          <label className="search">
            <Icon name="search" size={17} />
            <span className="sr-only">جستجو</span>
            <input type="search" placeholder="جستجوی اکانت، پروژه یا دستگاه…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <button type="button" className="btn primary" onClick={onNew}>
            <Icon name="plus" size={17} stroke={2} />
            اکانت جدید
          </button>
        </div>
      </header>

      {db.accounts.length === 0 ? (
        <div className="card empty">
          <Icon name="eye" size={36} stroke={1.4} />
          <h2>هنوز اکانتی ثبت نشده</h2>
          <p className="muted">اولین اکانت کلادت را اضافه کن، یا با داده‌ی نمونه ببین اپ چطور کار می‌کند.</p>
          <div className="row gap-10">
            <button type="button" className="btn primary" onClick={onNew}>
              <Icon name="plus" size={17} stroke={2} />
              افزودن اکانت
            </button>
            <button type="button" className="btn" onClick={() => replaceDatabase(sampleDatabase(newId))}>
              بارگذاری داده‌ی نمونه
            </button>
          </div>
        </div>
      ) : (
        <>
          <section aria-label="خلاصه" className="stats">
            <div className="card stat">
              <span className="muted small">اکانت‌های فعال</span>
              <div className="row baseline gap-6">
                <M className="big">{active.length}</M>
                <M className="faint">/ {db.accounts.length}</M>
              </div>
              <span className="muted xsmall">
                <M>{db.accounts.length - active.length}</M> اکانت غیرفعال
              </span>
            </div>
            <div className="card stat">
              <span className="muted small">دستگاه‌ها</span>
              <M className="big">{db.devices.length}</M>
              <span className="muted xsmall">
                <M>{multiDevice}</M> اکانت روی بیش از یک دستگاه
              </span>
            </div>
            <div className="card stat">
              <span className="muted small">نزدیک‌ترین ریست</span>
              {soonestReset ? (
                <>
                  <span className="stat-value">
                    <Countdown to={soonestReset.at} now={now} />
                  </span>
                  <span className="muted xsmall">
                    {soonestReset.a.label} · {WEEKDAY_NAMES[soonestReset.at.getDay()]} <M>{formatTime(soonestReset.at)}</M>
                  </span>
                </>
              ) : (
                <span className="muted">—</span>
              )}
            </div>
            <div className={`card stat ${renewDays !== null && renewDays <= 5 ? 'warn' : ''}`}>
              <span className="small">نزدیک‌ترین تمدید</span>
              {soonestRenewal ? (
                <>
                  <span className="stat-value">
                    <M>{renewDays}</M> روز مانده
                  </span>
                  <span className="xsmall">
                    {soonestRenewal.label} · <M>{formatDate(soonestRenewal.renewalDate!, db.settings.calendar)}</M>
                  </span>
                </>
              ) : (
                <span className="muted">—</span>
              )}
            </div>
          </section>

          <section className="stack-14">
            <div className="row-between wrap gap-12">
              <div className="row wrap gap-12">
                <h2 className="section-title">اکانت‌ها</h2>
                {(db.settings.sync.key || db.accounts.some((a) => a.direct)) && <SyncButton now={now} server={!!db.settings.sync.key} />}
              </div>
              <div className="row wrap gap-10">
                <Segmented<Filter>
                  label="فیلتر وضعیت"
                  value={filter}
                  onChange={setFilter}
                  options={[
                    { value: 'all', label: <>همه <M className="count">{db.accounts.length}</M></> },
                    { value: 'active', label: <>فعال <M className="count">{active.length}</M></> },
                    { value: 'inactive', label: <>غیرفعال <M className="count">{db.accounts.length - active.length}</M></> },
                  ]}
                />
                {projectOptions.length > 2 && (
                  <div className="row gap-6">
                    <Select<string> label="فیلتر پروژه" value={project} onChange={setProject} options={projectOptions} className="project-filter" />
                    <button type="button" className="btn manage-projects" aria-label="مدیریت پروژه‌ها" title="تغییر نام یا حذف پروژه‌ها" onClick={() => setManaging(true)}>
                      <Icon name="sliders" size={15} />
                    </button>
                  </div>
                )}
                <div className="row gap-8 small muted">
                  مرتب‌سازی
                  <Select<Sort>
                    label="مرتب‌سازی"
                    value={sort}
                    onChange={setSort}
                    options={[
                      { value: 'reset', label: 'نزدیک‌ترین ریست' },
                      { value: 'free', label: 'بیشترین ظرفیت آزاد' },
                      { value: 'renew', label: 'نزدیک‌ترین تمدید' },
                      { value: 'name', label: 'نام' },
                    ]}
                  />
                </div>
              </div>
            </div>
            {list.length === 0 ? (
              <p className="muted">اکانتی با این فیلتر پیدا نشد.</p>
            ) : (
              <div className="cards">
                {list.map((a) => (
                  <AccountCard key={a.id} account={a} devices={devices} now={now} calendar={db.settings.calendar} onEdit={() => onEdit(a.id)} />
                ))}
              </div>
            )}
          </section>
        </>
      )}
      {managing && (
        <ProjectsManager
          onClose={() => {
            setManaging(false);
            setProject(ALL_PROJECTS);
          }}
        />
      )}
    </div>
  );
}
