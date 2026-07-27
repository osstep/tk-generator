import type { ReactNode } from "react";

interface Props {
  id?: string;
  label: string;
  required?: boolean;
  placeholder: string;
  value: string;
  disabled?: boolean;
  rows?: number;
  onChange: (val: string) => void;
  /** Optional node rendered on the label row, right-aligned (e.g. a toggle). */
  labelAccessory?: ReactNode;
}

/**
 * Multiline sibling of TextField — used for pasting raw Jira / Confluence text
 * as an alternative to a source URL. Shares the .field / .input-wrap styling.
 */
export function TextArea(props: Props) {
  return (
    <div className="field">
      <div className="field-label">
        <span>
          {props.label}
          {props.required ? <span className="field-required">*</span> : null}
        </span>
        {props.labelAccessory}
      </div>
      <div className="input-wrap input-wrap-area">
        <textarea
          id={props.id}
          className="textarea-input"
          placeholder={props.placeholder}
          value={props.value}
          disabled={props.disabled}
          rows={props.rows ?? 6}
          onChange={(e) => props.onChange(e.target.value)}
        />
      </div>
    </div>
  );
}
