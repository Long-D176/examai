import {
  type InputHTMLAttributes,
  type ReactNode,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useSearchParams } from 'react-router-dom';

export function useUrlFilters<T extends Record<string, string>>(defaults: T) {
  const [query, setQuery] = useSearchParams();
  const schema = JSON.stringify(defaults);
  const values = JSON.stringify(
    Object.fromEntries(
      Object.entries(defaults).map(([key, value]) => [key, query.get(key) ?? value]),
    ),
  );
  const filters = useMemo(() => JSON.parse(values) as T, [values]);
  function update(next: T) {
    setQuery(
      (current) => {
        const result = new URLSearchParams(current);
        for (const [key, value] of Object.entries(next)) {
          if (value) result.set(key, value);
          else result.delete(key);
        }
        result.delete('page');
        return result;
      },
      { replace: true },
    );
  }
  const rawPage = Number(query.get('page'));
  const page = Number.isFinite(rawPage) ? Math.max(1, Math.floor(rawPage)) : 1;
  function setPage(next: number) {
    setQuery((current) => {
      const result = new URLSearchParams(current);
      result.set('page', String(next));
      return result;
    });
  }
  return {
    filters,
    update,
    clear: () => update(JSON.parse(schema) as T),
    active: Object.entries(filters).some(([k, v]) => v !== defaults[k]),
    query,
    setQuery,
    page,
    setPage,
  };
}

export function FilterBar({
  children,
  active,
  onClear,
  className = 'admin-filters',
  label = 'Bộ lọc',
}: {
  children: ReactNode;
  active: boolean;
  onClear: () => void;
  className?: string;
  label?: string;
}) {
  return (
    <form className={className} aria-label={label} onSubmit={(event) => event.preventDefault()}>
      {children}
      {active && (
        <button type="button" className="button secondary" onClick={onClear}>
          Xóa lọc
        </button>
      )}
    </form>
  );
}

/** Enter flushes immediately; navigation/clear cancels pending input. */
export function FilterSearch({
  value,
  onValue,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'> & {
  value: string;
  onValue: (value: string) => void;
}) {
  const [query] = useSearchParams();
  const navigation = query.toString();
  const [draft, setDraft] = useState(value);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const callback = useRef(onValue);
  callback.current = onValue;
  useEffect(() => {
    clearTimeout(timer.current);
    setDraft(value);
  }, [value, navigation]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <input
      {...props}
      value={draft}
      onChange={(event) => {
        const next = event.target.value;
        setDraft(next);
        clearTimeout(timer.current);
        timer.current = setTimeout(() => callback.current(next), 300);
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          clearTimeout(timer.current);
          callback.current(draft);
        }
      }}
    />
  );
}
