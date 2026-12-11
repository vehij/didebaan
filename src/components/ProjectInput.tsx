import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { allProjects, cleanProjects, deleteProject, renameProject, useDb } from '../lib/store';
import { M, Modal } from './ui';
import { Icon } from './Icon';

/**
 * Free-text project field with suggestions from every project already used on an account or a
 * device, shown in the app's own dropdown rather than the system one.
 */
export function ProjectInput({
  value,
  onChange,
  placeholder,
  label = 'پروژه',
  exclude = [],
  onCommit,
  onBackspaceEmpty,
  chips,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  label?: string;
  /** Names left out of the suggestions. */
  exclude?: string[];
  /** When set the field collects several names: picking or confirming one hands it over and clears the text. */
  onCommit?: (name: string) => void;
  onBackspaceEmpty?: () => void;
  chips?: React.ReactNode;
}) {
  const db = useDb();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);

  const q = value.trim().toLowerCase();
  const all = allProjects(db);
  const matches = all.filter((p) => p.toLowerCase().includes(q) && p !== value.trim() && !exclude.includes(p));
  const show = open && matches.length > 0;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const pick = (p: string) => {
    if (onCommit && p) {
      onCommit(p);
      onChange('');
    } else onChange(p);
    setOpen(false);
    setActive(-1);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(matches.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && show && active >= 0) {
      e.preventDefault();
      pick(matches[active]);
    } else if (onCommit && (e.key === 'Enter' || e.key === ',' || e.key === '،') && value.trim()) {
      e.preventDefault();
      pick(value.trim());
    } else if (onCommit && e.key === 'Backspace' && !value) {
      onBackspaceEmpty?.();
    } else if (e.key === 'Escape' && show) {
      // Close the list, not the surrounding form.
      e.stopPropagation();
      setOpen(false);
    }
  };

  return (
    <div className="field" ref={root}>
      <label className="field-label" htmlFor={id}>
        {label}
      </label>
      {chips}
      <div className="combo">
        <span className="input-icon">
          <Icon name="folder" size={17} />
          <input
            id={id}
            className="input"
            role="combobox"
            aria-expanded={show}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            aria-activedescendant={show && active >= 0 ? `${id}-${active}` : undefined}
            autoComplete="off"
            value={value}
            placeholder={placeholder}
            onFocus={() => setOpen(true)}
            onChange={(e) => {
              onChange(e.target.value);
              setOpen(true);
              setActive(-1);
            }}
            onKeyDown={onKeyDown}
          />
          {value && (
            <button type="button" className="combo-clear" aria-label="پاک کردن پروژه" onClick={() => pick('')}>
              <Icon name="x" size={14} />
            </button>
          )}
        </span>
        {show && (
          <ul className="select-list" id={`${id}-list`} role="listbox" aria-label="پروژه‌های قبلی">
            {matches.map((p, i) => (
              <li
                key={p}
                id={`${id}-${i}`}
                role="option"
                aria-selected={i === active}
                className={i === active ? 'active' : undefined}
                onMouseEnter={() => setActive(i)}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
              >
                <Icon name="folder" size={14} />
                <span className="grow">{p}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

export function ProjectTag({ project }: { project: string }) {
  if (!project) return null;
  return (
    <span className="project-tag">
      <Icon name="folder" size={13} />
      {project}
    </span>
  );
}

/** Several projects on one account: the chosen ones as removable chips, plus the same suggestion field. */
export function ProjectsInput({
  value,
  onChange,
  text,
  onText,
  placeholder,
}: {
  value: string[];
  onChange: (v: string[]) => void;
  text: string;
  onText: (v: string) => void;
  placeholder: string;
}) {
  return (
    <ProjectInput
      label="پروژه‌ها"
      value={text}
      onChange={onText}
      placeholder={value.length ? 'یک پروژه‌ی دیگر…' : placeholder}
      exclude={value}
      onCommit={(name) => onChange(cleanProjects([...value, name]))}
      onBackspaceEmpty={() => onChange(value.slice(0, -1))}
      chips={
        value.length > 0 && (
          <div className="project-chips">
            {value.map((p) => (
              <span key={p} className="project-chip">
                <Icon name="folder" size={12} />
                {p}
                <button type="button" aria-label={`برداشتن ${p}`} onClick={() => onChange(value.filter((x) => x !== p))}>
                  <Icon name="x" size={11} />
                </button>
              </span>
            ))}
          </div>
        )
      }
    />
  );
}

function ProjectRow({ name, uses }: { name: string; uses: number }) {
  const [text, setText] = useState(name);
  const [armed, setArmed] = useState(false);
  const changed = text.trim() !== name && text.trim() !== '';
  const save = () => changed && renameProject(name, text);
  return (
    <li className="project-row">
      <span className="input-icon grow">
        <Icon name="folder" size={15} />
        <input
          className="input"
          aria-label={`نام پروژه‌ی ${name}`}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') save();
          }}
        />
      </span>
      <M className="muted xsmall">{uses}</M>
      {changed ? (
        <button type="button" className="btn sm primary" onClick={save}>
          ذخیره
        </button>
      ) : armed ? (
        <button type="button" className="btn sm danger" onClick={() => deleteProject(name)} onBlur={() => setArmed(false)}>
          مطمئنی؟
        </button>
      ) : (
        <button type="button" className="btn sm ghost" aria-label={`حذف پروژه‌ی ${name}`} onClick={() => setArmed(true)}>
          <Icon name="trash" size={14} />
        </button>
      )}
    </li>
  );
}

/** Rename or remove a project everywhere it is used. */
export function ProjectsManager({ onClose }: { onClose: () => void }) {
  const db = useDb();
  const names = allProjects(db);
  const uses = (p: string) => db.accounts.filter((a) => a.projects.includes(p)).length + db.devices.filter((d) => d.project.trim() === p).length;
  return (
    <Modal
      title="پروژه‌ها"
      subtitle="تغییر نام یا حذف، روی همه‌ی اکانت‌ها و دستگاه‌ها اعمال می‌شود. خود اکانت‌ها و دستگاه‌ها دست نمی‌خورند."
      onClose={onClose}
      footer={
        <button type="button" className="btn primary" onClick={onClose}>
          بستن
        </button>
      }
    >
      {names.length === 0 ? (
        <p className="muted small">هنوز پروژه‌ای نیست. در ویرایش هر اکانت یا دستگاه می‌توانی پروژه اضافه کنی.</p>
      ) : (
        <ul className="project-rows">
          {names.map((p) => (
            <ProjectRow key={p} name={p} uses={uses(p)} />
          ))}
        </ul>
      )}
    </Modal>
  );
}
