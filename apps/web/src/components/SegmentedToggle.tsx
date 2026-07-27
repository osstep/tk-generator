interface Option<T extends string> {
  value: T;
  label: string;
}

interface Props<T extends string> {
  value: T;
  options: Option<T>[];
  disabled?: boolean;
  onChange: (value: T) => void;
  ariaLabel?: string;
}

/**
 * Compact two-way (or N-way) segmented switch used in the sidebar to pick the
 * input mode of a source field ("Ссылка | Текст", "Ссылка | Изображения").
 */
export function SegmentedToggle<T extends string>(props: Props<T>) {
  return (
    <div className="segmented" role="tablist" aria-label={props.ariaLabel}>
      {props.options.map((opt) => {
        const active = opt.value === props.value;
        return (
          <button
            key={opt.value}
            type="button"
            role="tab"
            aria-selected={active}
            className={"segmented-btn" + (active ? " segmented-btn-active" : "")}
            disabled={props.disabled}
            onClick={() => {
              if (!active) props.onChange(opt.value);
            }}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}
