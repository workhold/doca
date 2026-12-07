import { requireNativeModule } from "expo";
import * as FS from "expo-file-system";
import { Platform } from "react-native";
import { ApiError, uuid } from "./api";
import { fileRowPath, type FileItem, type ParentType } from "./file-browser-data";
import { exportFileNames, transferFileBatch, type TransferFailure, type TransferProgress } from "./file-transfer-data";
import type { Session } from "./session";
import { apiErrorMessage } from "./system-errors";

type UploadFile = { uri: string; name: string };
type TransferOptions = {
  session: Session;
  signal: AbortSignal;
  progress: (value: TransferProgress) => void;
  failureMessage: string;
};
type TransferReport = { count: number; failures: TransferFailure[] };
type NativeExport = {
  copyToDirectoryAsync: (source: string, directory: string, mime: string) => Promise<void>;
  exportFilesAsync: (sources: string[]) => Promise<number>;
};

async function runNetworkTask<Result>(
  task: { cancelAsync: () => Promise<void> },
  start: () => Promise<Result>,
  signal: AbortSignal,
) {
  if (signal.aborted) return undefined;
  const cancel = () => { void task.cancelAsync().catch(() => undefined); };
  signal.addEventListener("abort", cancel, { once: true });
  try {
    return await start();
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export async function uploadFolderFiles(
  files: readonly UploadFile[],
  destination: { parentType: ParentType; parentId: string },
  { session, signal, progress, failureMessage, sizeLimitMessage }: TransferOptions & { sizeLimitMessage: string },
): Promise<TransferReport> {
  const { completed, failures } = await transferFileBatch(files, async (file) => {
    const params = new URLSearchParams({ ...destination, filename: file.name });
    const task = FS.createUploadTask(`${session.origin}/api/v1/files/items?${params}`, file.uri, {
      httpMethod: "POST",
      sessionType: FS.FileSystemSessionType.FOREGROUND,
      uploadType: FS.FileSystemUploadType.BINARY_CONTENT,
      headers: { Authorization: `Bearer ${session.token}`, "Content-Type": "application/octet-stream" },
    });
    const result = await runNetworkTask(task, () => task.uploadAsync(), signal);
    if (!result) throw new Error(failureMessage);
    if (result.status >= 200 && result.status < 300) return;
    if (result.status === 413) throw new ApiError(result.status, sizeLimitMessage);
    let message = failureMessage;
    try {
      const body = JSON.parse(result.body) as { message?: string };
      if (typeof body.message === "string" && body.message) message = apiErrorMessage(body.message);
    } catch { /* Keep the localized message if the response is not JSON. */ }
    throw new ApiError(result.status, message);
  }, progress, signal);
  return { count: completed.length, failures };
}

export async function clearPickedUploadFiles(files: readonly UploadFile[]) {
  if (!FS.cacheDirectory) return;
  const documentCache = `${FS.cacheDirectory}DocumentPicker/`;
  const photoCache = `${FS.cacheDirectory}ImagePicker/`;
  await Promise.allSettled(files
    .filter(({ uri }) => uri.startsWith(documentCache) || uri.startsWith(photoCache))
    .map(({ uri }) => FS.deleteAsync(uri, { idempotent: true })));
}

export async function saveFolderFiles(
  files: readonly FileItem[],
  { session, signal, progress, failureMessage }: TransferOptions,
): Promise<TransferReport | null> {
  const exporter = requireNativeModule<NativeExport>("DocaFileExport");
  const permissions = Platform.OS === "android" ? await FS.StorageAccessFramework.requestDirectoryPermissionsAsync() : undefined;
  if (signal.aborted || (permissions && !permissions.granted)) return null;
  const destination = permissions?.granted ? permissions.directoryUri : undefined;
  if (!FS.cacheDirectory) throw new Error(failureMessage);
  const temporary = `${FS.cacheDirectory}doca-folder-transfers/${uuid()}/`;
  const names = exportFileNames(files.map((file) => file.name));
  await FS.makeDirectoryAsync(temporary, { intermediates: true });
  try {
    const { completed, failures } = await transferFileBatch(files, async (file, index) => {
      const uri = temporary + encodeURIComponent(names[index]!);
      try {
        const path = fileRowPath({ ...file, kind: "file" });
        const task = FS.createDownloadResumable(`${session.origin}/api/v1${path}/content?download=1`, uri, {
          sessionType: FS.FileSystemSessionType.FOREGROUND,
          headers: { Authorization: `Bearer ${session.token}` },
        });
        const response = await runNetworkTask(task, () => task.downloadAsync(), signal);
        if (signal.aborted || !response) throw new Error(failureMessage);
        if (response.status !== 200) throw new ApiError(response.status, failureMessage);
        const info = await FS.getInfoAsync(uri);
        if (!info.exists || info.isDirectory || info.size !== file.size || signal.aborted) throw new Error(failureMessage);
        if (destination) await exporter.copyToDirectoryAsync(uri, destination, file.mime || "application/octet-stream");
        return uri;
      } finally {
        if (destination) await FS.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      }
    }, progress, signal);
    if (signal.aborted) return null;
    if (destination || !completed.length) return { count: completed.length, failures };
    const count = await exporter.exportFilesAsync(completed);
    return count ? { count, failures } : null;
  } finally {
    await FS.deleteAsync(temporary, { idempotent: true }).catch(() => undefined);
  }
}
