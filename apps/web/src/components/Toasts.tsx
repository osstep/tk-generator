import { useAppStore } from "../store/useAppStore";
import { CheckIcon, CloseIcon } from "../icons";

export function Toasts() {
  const toasts = useAppStore((s) => s.toasts);
  if (toasts.length === 0) return null;
  return (
    <div className="toast-stack">
      {toasts.map((t) => (
        <div key={t.id} className={`toast toast-${t.kind}`}>
          <span className="toast-icon">
            {t.kind === "success" ? <CheckIcon size={14} /> : <CloseIcon size={14} />}
          </span>
          <span>{t.message}</span>
        </div>
      ))}
    </div>
  );
}
