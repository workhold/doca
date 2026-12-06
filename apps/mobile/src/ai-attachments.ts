import * as FileSystem from "expo-file-system";
import { api } from "./api";
import type { Session } from "./session";

export type ChatAttachment = {
  id: string;
  filename: string;
  mime: string;
  size: number;
  uri?: string;
};
export type AiAttachmentLimits = { maxFiles: number; maxFileBytes: number; maxTotalBytes: number };

type UploadedAttachment = ChatAttachment & { extractStatus: "pending" | "ready" | "failed" };

export type DraftAttachment = {
  localId: string;
  name: string;
  mime: string;
  size: number;
  uri?: string;
  sourceFileId?: string;
  uploaded?: UploadedAttachment;
};

export function fitsAiAttachments(files: DraftAttachment[], limits: AiAttachmentLimits) {
  return (!limits.maxFiles || files.length <= limits.maxFiles)
    && files.every(({ size }) => size > 0 && (!limits.maxFileBytes || size <= limits.maxFileBytes))
    && (!limits.maxTotalBytes || files.reduce((sum, { size }) => sum + size, 0) <= limits.maxTotalBytes);
}

function pause(signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const stop = () => { clearTimeout(timer); reject(new Error("upload_cancelled")); };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", stop);
      resolve();
    }, 700);
    signal.addEventListener("abort", stop, { once: true });
  });
}

async function upload(file: DraftAttachment, session: Session, signal: AbortSignal) {
  if (file.sourceFileId) {
    return api<UploadedAttachment>(`/files/items/${encodeURIComponent(file.sourceFileId)}/attach`, {
      body: { purpose: "ai_attachment" }, session, signal,
    });
  }
  if (!file.uri) throw new Error("upload_body_invalid");
  const localFile = await FileSystem.getInfoAsync(file.uri);
  if (!localFile.exists || localFile.isDirectory) throw new Error("upload_body_invalid");
  const task = FileSystem.createUploadTask(
    `${session.origin}/api/v1/assets?purpose=ai_attachment&filename=${encodeURIComponent(file.name)}`,
    file.uri,
    {
      httpMethod: "POST",
      uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
      headers: { accept: "application/json", authorization: `Bearer ${session.token}`, "content-type": "application/octet-stream" },
    },
  );
  const cancel = () => { void task.cancelAsync().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    const response = await task.uploadAsync();
    if (!response) throw new Error("upload_cancelled");
    const data = JSON.parse(response.body);
    if (response.status >= 400 || !data.id) throw new Error(data.message || "upload_failed");
    return { ...data, uri: file.uri } as UploadedAttachment;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function prepareAiAttachment(
  file: DraftAttachment,
  session: Session,
  signal: AbortSignal,
  remember: (file: DraftAttachment) => void,
): Promise<ChatAttachment> {
  if (signal.aborted) throw new Error("upload_cancelled");
  let uploaded = file.uploaded ?? await upload(file, session, signal);
  remember({ ...file, uploaded });
  while (uploaded.extractStatus === "pending") {
    if (signal.aborted) throw new Error("upload_cancelled");
    const result = await api<{ status: UploadedAttachment["extractStatus"]; error?: string }>(
      `/assets/${encodeURIComponent(uploaded.id)}/extract`, { session, signal },
    );
    if (result.status === "failed") throw new Error(result.error || "upload_parse_failed");
    uploaded = { ...uploaded, extractStatus: result.status };
    if (uploaded.extractStatus === "pending" && !signal.aborted) await pause(signal);
  }
  if (uploaded.extractStatus !== "ready") throw new Error("upload_parse_failed");
  remember({ ...file, uploaded });
  return uploaded;
}
