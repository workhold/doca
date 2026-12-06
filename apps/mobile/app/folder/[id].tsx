import { Stack, useLocalSearchParams } from "expo-router";
import { folderTitle } from "../../src/file-browser-data";
import { FileCategories } from "../../src/file-categories";
import { FolderBrowser } from "../../src/folder-browser";
import { useI18n } from "../../src/locale";

export default function Folder() {
  const { id, title, parentType, rootFolderId, containerId } = useLocalSearchParams<{
    id: string;
    title?: string;
    parentType?: string;
    rootFolderId?: string;
    containerId?: string;
  }>();
  const { t } = useI18n();
  const type = parentType === "system" || parentType === "document" ? parentType : "folder";
  return type === "system" && id === "system" ? (
    <>
      <Stack.Screen options={{ title: folderTitle({ id, type, name: title || "" }, t) }} />
      <FileCategories system />
    </>
  ) : <FolderBrowser key={`${type}:${id}`} parentType={type} parentId={id} rootFolderId={rootFolderId} containerId={containerId} title={title} />;
}
