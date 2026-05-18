import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Priority, TestCase } from "@tk/shared";
import { cardToMarkdown } from "../lib/markdown";

const PRIORITY_LABEL: Record<Priority, string> = {
  Highest: "highest_priority",
  High: "high_priority",
  Medium: "medium_priority",
  Low: "low_priority",
  Lowest: "lowest_priority",
};
const PRIORITY_CLASS: Record<Priority, string> = {
  Highest: "badge-highest",
  High: "badge-high",
  Medium: "badge-medium",
  Low: "badge-low",
  Lowest: "badge-lowest",
};

interface Props {
  tc: TestCase;
  index: number;
  jiraId: string | null;
  onChange: (markdown: string) => void;
}

export function MarkdownCard({ tc, index, jiraId, onChange }: Props) {
  const taRef = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState(() => cardToMarkdown(tc, jiraId));

  // Resize textarea to fit content.
  const autosize = () => {
    const ta = taRef.current;
    if (!ta) return;
    ta.style.height = "0";
    ta.style.height = ta.scrollHeight + "px";
  };
  useLayoutEffect(autosize, [value]);
  useEffect(autosize, []);

  const label = PRIORITY_LABEL[tc.priority];
  const cls = PRIORITY_CLASS[tc.priority];

  return (
    <div className="card-markdown" style={{ animationDelay: `${index * 0.08}s` }}>
      <div className="card-markdown-header">
        <div className="card-markdown-header-left">
          <div className="card-markdown-id">{tc.id}</div>
          <span className="md-badge">Markdown-редактор</span>
        </div>
        <span className={`badge ${cls}`}>{label}</span>
      </div>
      <textarea
        ref={taRef}
        className="card-markdown-editor"
        spellCheck={false}
        value={value}
        onChange={(e) => {
          setValue(e.target.value);
          onChange(e.target.value);
        }}
      />
    </div>
  );
}
