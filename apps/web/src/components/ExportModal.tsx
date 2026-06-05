import { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { CloseIcon, ExportIcon, InfoIcon } from "../icons";
import { Combobox } from "./Combobox";
import { useAppStore } from "../store/useAppStore";

interface Props {
  jobId: string;
  testCaseIds: string[];
  onClose: () => void;
}

export function ExportModal({ jobId, testCaseIds, onClose }: Props) {
  const [component, setComponent] = useState("");
  const [page, setPage] = useState("");
  const [feature, setFeature] = useState("");
  const [loading, setLoading] = useState(false);

  const fetchComponent = useCallback((q: string) => api.allureCfValues("component", q), []);
  const fetchPage = useCallback((q: string) => api.allureCfValues("page", q), []);
  const fetchFeature = useCallback((q: string) => api.allureCfValues("feature", q), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, loading]);

  const canExport =
    !loading &&
    component.trim() &&
    page.trim() &&
    feature.trim();

  const showToast = useAppStore((s) => s.showToast);

  async function doExport() {
    setLoading(true);
    try {
      const resp = await api.exportAllure({
        jobId,
        testCaseIds,
        component: component.trim(),
        page: page.trim(),
        feature: feature.trim(),
      });
      const errorCount = resp.errors?.length ?? 0;
      if (resp.mocked) {
        showToast(`Экспорт (mock): ${resp.exported} тест-кейс(а/ов)`, "success");
      } else if (resp.exported > 0 && errorCount === 0) {
        showToast(`Экспортировано в Allure: ${resp.exported}`, "success");
      } else if (resp.exported > 0 && errorCount > 0) {
        const firstErr = resp.errors?.[0]?.message ?? "unknown";
        showToast(
          `Экспорт частично: ${resp.exported} ок, ${errorCount} с ошибкой. Первая: ${firstErr.slice(0, 200)}`,
          "error",
        );
      } else {
        const firstErr = resp.errors?.[0]?.message ?? "ничего не создано";
        showToast(`Экспорт не удался: ${firstErr.slice(0, 300)}`, "error");
      }
      if (errorCount > 0) console.error("Allure export errors:", resp.errors);
      onClose();
    } catch (err) {
      showToast(`Ошибка экспорта: ${(err as Error).message}`, "error");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div
      className="modal-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !loading) onClose();
      }}
    >
      <div className="modal">
        <div className="modal-head">
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ color: "var(--accent)", display: "flex" }}>
              <ExportIcon size={14} />
            </span>
            <span className="modal-title">
              Экспорт тест-кейсов в Allure TestOps
            </span>
          </div>
          <button
            type="button"
            className="modal-close"
            disabled={loading}
            onClick={onClose}
          >
            <CloseIcon size={14} />
          </button>
        </div>
        <div className="modal-body">
          <Combobox
            label="Component"
            required
            placeholder="Название компонента в Allure TestOps"
            value={component}
            disabled={loading}
            onChange={setComponent}
            fetchOptions={fetchComponent}
          />
          <Combobox
            label="Page"
            required
            placeholder="Название страницы в Allure TestOps"
            value={page}
            disabled={loading}
            onChange={setPage}
            fetchOptions={fetchPage}
          />
          <Combobox
            label="Feature"
            required
            placeholder="Название функциональности в Allure TestOps"
            value={feature}
            disabled={loading}
            onChange={setFeature}
            fetchOptions={fetchFeature}
          />

          <div className="modal-hint">
            <InfoIcon size={14} />
            <div className="area-hint-text">
              <div>
                · Обратите внимание, что поля «Component», «Page» и «Feature»
                обязательны для заполнения.
              </div>
              <div className="hint-bullet">
                · Указанные вами значения компонента, страницы и
                функциональности должны в точности совпадать с названиями
                целевых папок в Allure TestOps.
              </div>
            </div>
          </div>

          {loading && (
            <div className="modal-loading">
              <div className="spin" />
              <div className="loading-label">Идёт экспорт тест-кейсов...</div>
            </div>
          )}
        </div>
        <div className="modal-foot">
          <button
            type="button"
            className="btn-outline"
            disabled={loading}
            onClick={onClose}
          >
            Отмена
          </button>
          <button
            type="button"
            className="btn-accent"
            disabled={!canExport}
            onClick={() => void doExport()}
          >
            Экспортировать
          </button>
        </div>
      </div>
    </div>
  );
}
