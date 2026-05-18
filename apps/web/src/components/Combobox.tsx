import { useEffect, useRef, useState } from "react";
import { CloseIcon } from "../icons";

interface Option {
  id: number;
  name: string;
}

interface Props {
  label: string;
  required?: boolean;
  placeholder: string;
  value: string;
  disabled?: boolean;
  onChange: (val: string) => void;
  fetchOptions: (q: string) => Promise<Option[]>;
}

const DEBOUNCE_MS = 250;

export function Combobox(props: Props) {
  const { label, required, placeholder, value, disabled, onChange, fetchOptions } = props;
  const [open, setOpen] = useState(false);
  const [options, setOptions] = useState<Option[]>([]);
  const [loading, setLoading] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const [touched, setTouched] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqIdRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    const id = ++reqIdRef.current;
    setLoading(true);
    const timer = setTimeout(() => {
      void fetchOptions(value)
        .then((opts) => {
          if (reqIdRef.current !== id) return;
          setOptions(opts);
          setHighlight(opts.length ? 0 : -1);
        })
        .catch(() => {
          if (reqIdRef.current !== id) return;
          setOptions([]);
        })
        .finally(() => {
          if (reqIdRef.current === id) setLoading(false);
        });
    }, value ? DEBOUNCE_MS : 0);
    return () => clearTimeout(timer);
  }, [value, open, fetchOptions]);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (!wrapRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDoc);
    return () => document.removeEventListener("mousedown", onDoc);
  }, [open]);

  function pick(opt: Option) {
    onChange(opt.name);
    setOpen(false);
    setTouched(true);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) setOpen(true);
      setHighlight((h) => Math.min(options.length - 1, h + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlight((h) => Math.max(0, h - 1));
    } else if (e.key === "Enter") {
      if (open && highlight >= 0 && options[highlight]) {
        e.preventDefault();
        pick(options[highlight]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        e.preventDefault();
        setOpen(false);
      }
    }
  }

  const hasValue = value.length > 0;
  const trimmed = value.trim().toLowerCase();
  const matchesOption = options.some((o) => o.name.toLowerCase() === trimmed);
  // Warning is informational — free input is still allowed (Allure may not be configured).
  const showWarning = touched && hasValue && !loading && options.length > 0 && !matchesOption;

  return (
    <div className="field" ref={wrapRef}>
      <div className="field-label">
        {label}
        {required ? <span className="field-required">*</span> : null}
      </div>
      <div className="combobox">
        <div className="input-wrap">
          <input
            ref={inputRef}
            type="text"
            placeholder={placeholder}
            value={value}
            disabled={disabled}
            onChange={(e) => {
              onChange(e.target.value);
              setTouched(true);
              if (!open) setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            onKeyDown={onKeyDown}
            autoComplete="off"
          />
          <button
            type="button"
            className={"input-clear" + (hasValue ? " visible" : "")}
            disabled={disabled || !hasValue}
            tabIndex={-1}
            onClick={() => {
              onChange("");
              setTouched(true);
              inputRef.current?.focus();
              setOpen(true);
            }}
          >
            <CloseIcon size={14} />
          </button>
        </div>
        {open && !disabled && (
          <div className="combobox-pop">
            {loading && <div className="combobox-status">Загрузка…</div>}
            {!loading && options.length === 0 && (
              <div className="combobox-status">Нет совпадений</div>
            )}
            {!loading &&
              options.map((opt, i) => (
                <button
                  key={opt.id}
                  type="button"
                  className={"combobox-item" + (i === highlight ? " active" : "")}
                  onMouseEnter={() => setHighlight(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(opt);
                  }}
                >
                  {opt.name}
                </button>
              ))}
          </div>
        )}
      </div>
      {showWarning && (
        <div className="combobox-warning">Значение не найдено в Allure</div>
      )}
    </div>
  );
}
