import { MagicWandIcon } from "../icons";

export function Topbar() {
  return (
    <header className="topbar">
      <div className="logo">
        <MagicWandIcon size={18} />
      </div>
      <div className="topbar-divider" />
      <span className="topbar-title">AI-генератор тест-кейсов</span>
    </header>
  );
}
