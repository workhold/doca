import { Stack, useLocalSearchParams } from "expo-router";
import { folderTitle } from "../../src/file-browser-data";
import { FileCategories } from "../../src/file-categories";
import { FolderBrowser } from "../../src/folder-browser";
import { useI18n } from "../../src/locale";

export default function Folder() {
  const { id, title, parentType, rootFolderId } = useLocalSearchParams<{
    id: string;
    title?: string;
    parentType?: string;
    rootFolderId?: string;
  }>();
  const { t } = useI18n();
  const type = parentType === "system" || parentType === "document" ? parentType : "folder";
  return (
    <>
      <Stack.Screen options={{ title: folderTitle({ id, type, name: title || "" }, t) }} />
      {type === "system" && id === "system"
        ? <FileCategories system />
        : <FolderBrowser key={`${type}:${id}`} parentType={type} parentId={id} rootFolderId={rootFolderId} />}
    </>
  );
}
