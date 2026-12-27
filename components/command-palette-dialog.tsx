import { CalendarDays, Search, X } from "lucide-react";
import { useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";

import { monthTotals, relativeDay, type GithubData } from "@/lib/github-data";
import { languageColors } from "@/lib/language-colors";
import { buildPaletteItems, searchPalette, wordStart, type PaletteItem } from "@/lib/palette-search";
import { STOPS, number, plural, type StopIndex } from "./ridge/ridge-copy";
import { useKeyboardHints } from "./use-keyboard-hints";
import styles from "./command-palette.module.css";

type PaletteDialogProps = {
  initialQuery: string;
  onOpenChange(open: boolean): void;
  data: GithubData;
  onGoStop(index: StopIndex): void;
  onOpenRepo(name: string): void;
  onOpenMonth(key: string): void;
};

const groupLabels = { stop: "Sections", repo: "Projects", month: "Months" };

// Titles are unique within a kind, so this names an item across a data swap (the live repo list).
const itemKey = (item: PaletteItem) => `${item.kind}:${item.title}`;

function highlight(text: string, term: string, start = text.toLowerCase().indexOf(term)) {
  if (!term || start < 0) return text;
  const end = start + term.length;
  return <>{text.slice(0, start)}<mark>{text.slice(start, end)}</mark>{text.slice(end)}</>;
}

function Preview({ item, showKeys }: { item: PaletteItem; showKeys: boolean }) {
  switch (item.kind) {
    case "repo":
      return (
        <>
          <span className={styles.previewLabel}>Project</span>
          <h2 translate="no">{item.title}</h2>
          {item.subtitle && <p>{item.subtitle}</p>}
          <dl className={styles.meta}>
            <dt>Language</dt><dd>{item.repo.language || "None"}</dd>
            <dt>Last push</dt>
            <dd><time dateTime={item.repo.pushedAt}>{relativeDay(item.repo.pushedAt, new Date())}</time></dd>
            <dt>Opens in</dt><dd>{STOPS[2].title}</dd>
          </dl>
        </>
      );
    case "month": {
      const { days } = item.month;
      const max = Math.max(1, ...days);
      const activeDays = days.filter(Boolean).length;
      return (
        <>
          <span className={styles.previewLabel}>Month</span>
          <h2>{item.title}</h2>
          <p>{item.subtitle}, {plural(activeDays, "active day")}</p>
          <div className={styles.cells} aria-hidden="true">
            {days.map((count, day) => (
              <span key={day} style={count ? {
                backgroundColor: "var(--accent)", opacity: 0.25 + 0.75 * Math.sqrt(count / max),
              } : undefined} />
            ))}
          </div>
          <dl className={styles.meta}><dt>Opens in</dt><dd>{STOPS[1].title}</dd></dl>
        </>
      );
    }
    case "stop":
      return (
        <>
          <span className={styles.previewLabel}>Section 0{item.index + 1} of 04</span>
          <h2>{item.title}</h2>
          <p>{item.subtitle}</p>
          <dl className={styles.meta}>
            {showKeys && <><dt>Keys</dt><dd>{item.index + 1}, or ← →</dd></>}
            <dt>Link</dt><dd>{item.hash}</dd>
          </dl>
        </>
      );
  }
}

export function PaletteDialog({ initialQuery, onOpenChange, data, onGoStop, onOpenRepo, onOpenMonth }: PaletteDialogProps) {
  const shortcut = useKeyboardHints();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const pressedScrim = useRef(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const selectedRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const [query, setQuery] = useState(initialQuery);
  // Selection follows the item, not its row: the live repo list can reorder results while the palette is open.
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const { source, maxMonthTotal } = useMemo(() => {
    const months = monthTotals(data);
    return {
      source: buildPaletteItems(data.repos, months),
      maxMonthTotal: Math.max(1, ...months.map((month) => month.total)),
    };
  }, [data]);
  const { groups, count, term } = useMemo(() => searchPalette(source, query), [source, query]);
  const items = groups.flatMap((group) => group.items);
  const activeIndex = Math.max(0, items.findIndex((item) => itemKey(item) === selectedKey));
  const activeItem = items[activeIndex];

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    dialog.showModal();
    inputRef.current?.focus();
    return () => dialog.close();
  }, []);

  useLayoutEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, term]);

  function close() {
    // Not left to the unmount: React drops events while it commits, so a focused week would miss its focus coming back.
    dialogRef.current?.close();
    onOpenChange(false);
  }

  function choose(item: PaletteItem) {
    switch (item.kind) {
      case "stop": onGoStop(item.index); break;
      case "repo": onOpenRepo(item.repo.name); break;
      case "month": onOpenMonth(item.month.key); break;
    }
    close();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    event.stopPropagation();
    if (event.nativeEvent.isComposing) return;

    const { key } = event;
    if (key === "Escape" || ((event.metaKey || event.ctrlKey) && key.toLowerCase() === "k")) {
      event.preventDefault();
      close();
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      event.preventDefault();
      if (activeItem) {
        const nextIndex = activeIndex + (key === "ArrowDown" ? 1 : -1);
        setSelectedKey(itemKey(items[Math.max(0, Math.min(nextIndex, items.length - 1))]));
        inputRef.current?.focus();
      }
    } else if (key === "Enter" && event.target === inputRef.current) {
      event.preventDefault();
      if (activeItem) choose(activeItem);
    } else if (key === "Tab") {
      event.preventDefault();
      if (event.target === inputRef.current) closeRef.current?.focus();
      else inputRef.current?.focus();
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-modal="true"
      aria-label="Go anywhere"
      onKeyDown={handleKeyDown}
      onCancel={(event) => { event.preventDefault(); close(); }}
      // A drag that starts in the panel and ends on the scrim clicks the dialog too, so only a press on the scrim closes it.
      onPointerDown={(event) => { pressedScrim.current = event.target === event.currentTarget; }}
      onClick={(event) => { if (pressedScrim.current && event.target === event.currentTarget) close(); }}
    >
      <div className={styles.panel}>
        <div className={styles.searchRow}>
          <Search size={18} aria-hidden="true" />
          <input
            ref={inputRef}
            className={styles.input}
            type="search"
            name="q"
            spellCheck={false}
            autoComplete="off"
            placeholder="Search projects, sections and months…"
            role="combobox"
            aria-label="Search projects, sections and months"
            aria-autocomplete="list"
            aria-controls={listId}
            aria-expanded="true"
            aria-activedescendant={activeItem ? `${listId}-${activeIndex}` : undefined}
            value={query}
            onChange={(event) => { setQuery(event.target.value); setSelectedKey(null); }}
          />
          <button ref={closeRef} type="button" className={styles.close} aria-label={shortcut ? "Close search (Esc)" : "Close search"} aria-keyshortcuts={shortcut ? "Escape" : undefined} onClick={close}>
            {shortcut ? <kbd>esc</kbd> : <X size={18} aria-hidden="true" />}
          </button>
        </div>
        <div className={styles.body}>
          <div className={styles.results}>
            <div id={listId} role="listbox" aria-label="Search results">
              {groups.map((group) => (
                <div key={group.kind} role="group" aria-labelledby={`${listId}-${group.kind}`}>
                  <div className={styles.group}>
                    <span id={`${listId}-${group.kind}`}>{groupLabels[group.kind]}</span>
                    <span aria-hidden="true">{group.count}</span>
                  </div>
                  {group.items.map((item) => {
                    const index = items.indexOf(item);
                    const selected = index === activeIndex;
                    return (
                      <div
                        key={itemKey(item)}
                        id={`${listId}-${index}`}
                        ref={selected ? selectedRef : undefined}
                        className={styles.result}
                        role="option"
                        aria-selected={selected}
                        onPointerMove={(event) => { if (event.pointerType !== "touch") setSelectedKey(itemKey(item)); }}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => choose(item)}
                      >
                        <span className={styles.glyph} aria-hidden="true">
                          {item.kind === "stop" && <span className={styles.diamond} />}
                          {item.kind === "repo" && (
                            <span className={styles.dot} style={{ backgroundColor: languageColors.get(item.repo.language ?? "") }} />
                          )}
                          {item.kind === "month" && <CalendarDays size={14} />}
                        </span>
                        <b translate={item.kind === "repo" ? "no" : undefined}>{highlight(item.title, term)}</b>
                        {(item.kind !== "stop" || (term && !item.title.toLowerCase().includes(term))) && (
                          <small>{highlight(item.subtitle, term, item.subtitle.toLowerCase().search(wordStart(term)))}</small>
                        )}
                        <span className={styles.resultMeta}>
                          {item.kind === "stop" && <span className={styles.stopNumber} aria-hidden="true">0{item.index + 1}</span>}
                          {item.kind === "repo" && item.repo.language}
                          {item.kind === "month" && (
                            <>
                              <span className={styles.monthBar} aria-hidden="true">
                                <span style={{ width: `${item.month.total / maxMonthTotal * 100}%` }} />
                              </span>
                              <span aria-hidden="true">{number.format(item.month.total)}</span>
                            </>
                          )}
                        </span>
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
            {!count && (
              <p className={styles.empty} role="status">
                Nothing matches “{query.trim()}”.<br />Try a project, section or month.
              </p>
            )}
          </div>
          <div className={styles.preview} aria-live="polite">
            {activeItem && <Preview item={activeItem} showKeys={shortcut !== null} />}
          </div>
        </div>
        <div className={styles.footer}>
          {shortcut && <>
            <span><kbd>↑</kbd><kbd>↓</kbd> move</span>
            <span><kbd>↵</kbd> open</span>
            <span><kbd>{shortcut.text}</kbd> toggle</span>
          </>}
          <span className={styles.count}>{count} {count === 1 ? "result" : "results"}</span>
        </div>
      </div>
    </dialog>
  );
}
