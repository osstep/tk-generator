import { useCallback } from "react";
import { useDropzone } from "react-dropzone";
import type { ReactNode } from "react";
import type { UploadedImage } from "@tk/shared";
import { UploadIcon, CloseIcon } from "../icons";

interface Props {
  label: string;
  images: UploadedImage[];
  disabled?: boolean;
  onChange: (images: UploadedImage[]) => void;
  labelAccessory?: ReactNode;
}

function readAsDataUrl(file: File): Promise<UploadedImage> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve({ name: file.name, dataUrl: String(reader.result) });
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/**
 * Drag-and-drop / click-to-select uploader for mockup images — the alternative
 * to a Figma URL. Files are read into base64 data URIs client-side and handed
 * to the store; the backend resizes them before the vision request.
 */
export function ImageDropzone(props: Props) {
  const { images, onChange, disabled } = props;

  const onDrop = useCallback(
    async (accepted: File[]) => {
      if (accepted.length === 0) return;
      const read = await Promise.all(accepted.map(readAsDataUrl));
      // Append, capped at 8 (matches the backend cap).
      onChange([...images, ...read].slice(0, 8));
    },
    [images, onChange],
  );

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { "image/*": [] },
    multiple: true,
    disabled,
  });

  const removeAt = (idx: number) => {
    onChange(images.filter((_, i) => i !== idx));
  };

  return (
    <div className="field">
      <div className="field-label">
        <span>{props.label}</span>
        {props.labelAccessory}
      </div>

      <div
        {...getRootProps({
          className:
            "dropzone" +
            (isDragActive ? " dropzone-active" : "") +
            (disabled ? " dropzone-disabled" : ""),
        })}
      >
        <input {...getInputProps()} />
        <UploadIcon size={18} />
        <div className="dropzone-text">
          {isDragActive ? "Отпустите изображения" : "Перетащите изображения или нажмите для выбора"}
        </div>
        <div className="dropzone-hint">PNG, JPG · до 8 изображений</div>
      </div>

      {images.length > 0 && (
        <div className="thumb-grid">
          {images.map((img, i) => (
            <div className="thumb" key={`${img.name}-${i}`}>
              <img src={img.dataUrl} alt={img.name} />
              <button
                type="button"
                className="thumb-remove"
                disabled={disabled}
                title="Удалить"
                onClick={() => removeAt(i)}
              >
                <CloseIcon size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
