import { useState } from "react";
import { createRoot } from "react-dom/client";
import { OpenFileViewerPreview } from "@web/features/files/open-file-viewer-preview.js";
import { LocaleProvider } from "@web/shared/i18n.js";

function PreviewPair() {
  const [fileIndex, setFileIndex] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setFileIndex(fileIndex + 1)}>Open another PDF</button>
      <div style={{ display: "flex" }}>
        {["sidebar", "dialog"].map((slot) => (
          <div key={slot + fileIndex} data-pdf-preview={slot} data-pdf-index={fileIndex} style={{ width: 480, height: 640 }}>
            <OpenFileViewerPreview
              file={{ url: `/api/v1/files/items/preview-${fileIndex}/content`, name: "fixture.pdf", mime: "application/pdf" }}
            />
          </div>
        ))}
      </div>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <LocaleProvider initialLocale="en"><PreviewPair /></LocaleProvider>,
);
