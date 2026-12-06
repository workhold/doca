import * as FileSystem from "expo-file-system";
import { ApiError } from "./api";
import type { Session } from "./session";
import { apiErrorMessage } from "./system-errors";

export async function uploadImageAsset(
  session: Session,
  file: { uri: string; filename: string },
  destination: { purpose: "avatar" } | { purpose: "cover"; resourceId: string },
  fallback: string,
) {
  const params = new URLSearchParams({ ...destination, filename: file.filename.slice(0, 255) });
  const result = await FileSystem.uploadAsync(`${session.origin}/api/v1/assets?${params}`, file.uri, {
    httpMethod: "POST",
    uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
    headers: { authorization: `Bearer ${session.token}`, "content-type": "application/octet-stream" },
  });
  let body: { id?: string; message?: string } = {};
  try { body = JSON.parse(result.body); } catch { /* The connection may return a non-JSON response. */ }
  if (result.status >= 200 && result.status < 300 && body.id) return body.id;
  throw new ApiError(result.status, body.message ? apiErrorMessage(body.message) : fallback);
}
