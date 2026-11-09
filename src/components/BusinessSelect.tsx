import {
  createContext,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { Check, ChevronDown, Store } from "lucide-react";
import { businesses as baseBusinesses, type Business, type BusinessId } from "../data/mockData";

/** Lista de negócios disponíveis (inclui o negócio criado no onboarding). */
export const BusinessListContext = createContext<Business[]>(baseBusinesses);

export function BusinessSelect({
  value,
  onChange,
}: {
  value: BusinessId;
  onChange: (id: BusinessId) => void;
}) {
  const businesses = useContext(BusinessListContext);
  const [open, setOpen] = useState(false);
  const [focusIdx, setFocusIdx] = useState(0);
  const listId = useId();
  const labelId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const current = businesses.find((b) => b.id === value) ?? businesses[0];

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: PointerEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDoc);
    return () => document.removeEventListener("pointerdown", onDoc);
  }, [open]);

  useEffect(() => {
    if (open) listRef.current?.focus();
  }, [open]);

  const openList = () => {
    setFocusIdx(businesses.findIndex((b) => b.id === value));
    setOpen(true);
  };

  const choose = (id: BusinessId) => {
    onChange(id);
    setOpen(false);
    buttonRef.current?.focus();
  };

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    if (e.key === "ArrowDown") setFocusIdx((i) => Math.min(businesses.length - 1, i + 1));
    else if (e.key === "ArrowUp") setFocusIdx((i) => Math.max(0, i - 1));
    else if (e.key === "Home") setFocusIdx(0);
    else if (e.key === "End") setFocusIdx(businesses.length - 1);
    else if (e.key === "Enter" || e.key === " ") choose(businesses[focusIdx].id);
    else if (e.key === "Escape" || e.key === "Tab") {
      setOpen(false);
      if (e.key === "Escape") buttonRef.current?.focus();
      return;
    } else return;
    e.preventDefault();
  };

  return (
    <div ref={wrapRef} className="relative">
      <span id={labelId} className="sr-only">
        Meu negócio
      </span>
      <button
        ref={buttonRef}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-labelledby={`${labelId} ${listId}-value`}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            openList();
          }
        }}
        className="flex min-h-[60px] w-full items-center gap-3 rounded-2xl border border-line bg-white px-3 py-2.5 text-left shadow-card transition hover:border-line-strong"
      >
        <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-surface-3 text-primary">
          <Store aria-hidden className="size-5" />
        </span>
        <span className="min-w-0 flex-1" id={`${listId}-value`}>
          <span className="block text-[11px] font-medium text-muted">Meu negócio</span>
          <span className="block truncate text-[15px] font-semibold text-ink">{current.name}</span>
          <span className="sr-only">, </span>
          <span className="block truncate text-xs text-muted">
            {current.custom ? "Meu negócio (criado agora) · " : ""}
            {current.segment}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={`size-5 shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`}
        />
      </button>

      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          tabIndex={-1}
          aria-labelledby={labelId}
          aria-activedescendant={`${listId}-${businesses[focusIdx].id}`}
          onKeyDown={onListKey}
          className="pop-in absolute inset-x-0 top-full z-30 mt-2 overflow-hidden rounded-2xl border border-line bg-white p-1.5 shadow-xl outline-none"
        >
          {businesses.map((b, i) => {
            const selected = b.id === value;
            return (
              <li
                key={b.id}
                id={`${listId}-${b.id}`}
                role="option"
                aria-selected={selected}
                onClick={() => choose(b.id)}
                onPointerEnter={() => setFocusIdx(i)}
                className={`flex min-h-[52px] cursor-pointer items-center gap-3 rounded-xl px-3 py-2 ${
                  focusIdx === i ? "bg-surface-2" : ""
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-semibold text-ink">{b.name}</span>
                  <span className="block text-xs text-muted">
                    {b.custom ? "Meu negócio (criado agora) · " : ""}
                    {b.segment}
                    {b.lowHistory && " · negócio novo"}
                  </span>
                </span>
                {selected && (
                  <Check aria-hidden className="size-4 text-primary" strokeWidth={2.6} />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
