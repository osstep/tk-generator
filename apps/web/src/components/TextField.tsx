import { useRef, type ReactNode } from "react";
import { CloseIcon } from "../icons";

interface Props {
  id?: string;
  label: string;
  required?: boolean;
  placeholder: string;
  value: string;
  disabled?: boolean;
  onChange: (val: string) => void;
  onClear?: () => void;
  /** Optional node rendered on the label row, right-aligned (e.g. a toggle). */
  labelAccessory?: ReactNode;
}

export function TextField(props: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const hasValue = props.value.length > 0;
  return (
    <div className="field">
      <div className="field-label">
        <span>
          {props.label}
          {props.required ? <span className="field-required">*</span> : null}
        </span>
        {props.labelAccessory}
      </div>
      <div className="input-wrap">
        <input
          ref={inputRef}
          id={props.id}
          type="text"
          placeholder={props.placeholder}
          value={props.value}
          disabled={props.disabled}
          onChange={(e) => props.onChange(e.target.value)}
        />
        <button
          type="button"
          className={"input-clear" + (hasValue ? " visible" : "")}
          disabled={props.disabled || !hasValue}
          tabIndex={-1}
          onClick={() => {
            props.onClear?.();
            props.onChange("");
            inputRef.current?.focus();
          }}
        >
          <CloseIcon size={14} />
        </button>
      </div>
    </div>
  );
}
