import { type ReactNode, useEffect, useRef, useState } from 'react';

export interface CheckItem {
  id: string;
  label: string;
  detail?: string;
}

export interface CheckGroup {
  id: string;
  label: string;
  items: CheckItem[];
}

interface CheckDropdownProps {
  button: ReactNode;
  ariaLabel: string;
  groups: CheckGroup[];
  checked: ReadonlySet<string>;
  onToggle: (id: string, next: boolean) => void;
  /** When given, the panel offers all and none, overall and per section. */
  onSetMany?: (ids: string[], next: boolean) => void;
  /** No more than this many may be checked at once. */
  limit?: number;
  labels: {
    search: string;
    all: string;
    none: string;
    empty: string;
    limit?: string;
  };
}

const SEARCH_FROM = 9;

/** A button that opens a searchable list of checkboxes, grouped by section. */
export const CheckDropdown = ({
  button,
  ariaLabel,
  groups,
  checked,
  onToggle,
  onSetMany,
  limit,
  labels,
}: CheckDropdownProps) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const needle = query.trim().toLowerCase();
  const shown = groups
    .map((group) => ({
      ...group,
      items: needle
        ? group.items.filter((item) =>
            item.label.toLowerCase().includes(needle)
          )
        : group.items,
    }))
    .filter((group) => group.items.length > 0);
  const total = groups.reduce((sum, group) => sum + group.items.length, 0);
  const shownIds = shown.flatMap((group) => group.items.map((item) => item.id));
  const full = limit !== undefined && checked.size >= limit;

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        aria-haspopup="true"
        aria-expanded={open}
        aria-label={ariaLabel}
        className="flex h-9 items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3.5 text-xs font-semibold text-slate-100 transition-colors hover:bg-white/10"
        onClick={() => setOpen((current) => !current)}
      >
        {button}
        <svg
          width="10"
          height="6"
          viewBox="0 0 10 6"
          aria-hidden="true"
          className={`transition-transform ${open ? 'rotate-180' : ''}`}
        >
          <path
            d="M1 1l4 4 4-4"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 z-40 mt-2 flex max-h-[min(70vh,30rem)] w-[min(calc(100vw-3.5rem),22rem)] flex-col rounded-2xl border border-white/10 bg-[#0b1220] shadow-[0_24px_60px_-12px_rgba(0,0,0,0.9)]">
          <div className="space-y-2 border-b border-white/10 p-3">
            {total >= SEARCH_FROM && (
              <input
                type="search"
                value={query}
                placeholder={labels.search}
                aria-label={labels.search}
                className="h-8 w-full rounded-lg border border-white/15 bg-white/5 px-2.5 text-xs text-slate-100 placeholder:text-slate-400 focus:border-sky-400/60 focus:outline-none"
                onChange={(event) => setQuery(event.target.value)}
              />
            )}
            {onSetMany && (
              <div className="flex items-center gap-3 text-xs font-semibold">
                <button
                  type="button"
                  className="text-sky-300 hover:text-sky-200"
                  onClick={() => onSetMany(shownIds, true)}
                >
                  {labels.all}
                </button>
                <button
                  type="button"
                  className="text-sky-300 hover:text-sky-200"
                  onClick={() => onSetMany(shownIds, false)}
                >
                  {labels.none}
                </button>
              </div>
            )}
            {full && labels.limit && (
              <p className="text-xs text-slate-400">{labels.limit}</p>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-3 pt-2 [scrollbar-color:#475569_transparent] [scrollbar-width:thin]">
            {shown.length === 0 && (
              <p className="py-4 text-center text-xs text-slate-400">
                {labels.empty}
              </p>
            )}
            {shown.map((group) => {
              const ids = group.items.map((item) => item.id);
              const on = ids.filter((id) => checked.has(id)).length;
              return (
                <fieldset key={group.id} className="mt-2 min-w-0 first:mt-0">
                  <legend className="flex w-full items-center gap-2 py-1 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-400">
                    {onSetMany ? (
                      <label className="flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          className="accent-sky-400"
                          checked={on === ids.length}
                          ref={(element) => {
                            if (element) {
                              element.indeterminate = on > 0 && on < ids.length;
                            }
                          }}
                          onChange={(event) =>
                            onSetMany(ids, event.target.checked)
                          }
                        />
                        {group.label}
                      </label>
                    ) : (
                      group.label
                    )}
                    <span className="font-normal normal-case tracking-normal text-slate-400">
                      {on}/{ids.length}
                    </span>
                  </legend>
                  {group.items.map((item) => {
                    const isOn = checked.has(item.id);
                    return (
                      <label
                        key={item.id}
                        className={`flex min-h-8 cursor-pointer items-center gap-2 rounded-lg px-1.5 text-sm text-slate-100 hover:bg-white/5 ${
                          !isOn && full ? 'cursor-not-allowed opacity-40' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="shrink-0 accent-sky-400"
                          checked={isOn}
                          disabled={!isOn && full}
                          onChange={(event) =>
                            onToggle(item.id, event.target.checked)
                          }
                        />
                        <span className="min-w-0 flex-1 truncate">
                          {item.label}
                        </span>
                        {item.detail && (
                          <span className="shrink-0 text-xs tabular-nums text-slate-400">
                            {item.detail}
                          </span>
                        )}
                      </label>
                    );
                  })}
                </fieldset>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
