package app.doca.mobile.fileexport

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.IOException

class DocaFileExportModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("DocaFileExport")

    AsyncFunction("copyToDirectoryAsync") { source: String, destination: String, mime: String ->
      val context = checkNotNull(appContext.reactContext)
      val cache = File(context.cacheDir, "doca-folder-transfers").canonicalFile
      val sourceUri = Uri.parse(source)
      require(sourceUri.scheme == ContentResolver.SCHEME_FILE)
      val file = File(requireNotNull(sourceUri.path)).canonicalFile
      require(file.path.startsWith(cache.path + File.separator) && file.isFile)

      val tree = Uri.parse(destination)
      require(tree.scheme == ContentResolver.SCHEME_CONTENT && DocumentsContract.isTreeUri(tree))
      val folder = DocumentsContract.buildDocumentUriUsingTree(tree, DocumentsContract.getTreeDocumentId(tree))
      val resolver = context.contentResolver
      val written = DocumentsContract.createDocument(resolver, folder, mime, file.name)
        ?: throw IOException("Could not create the destination file.")
      try {
        val bytes = resolver.openOutputStream(written, "w")?.use { output ->
          file.inputStream().use { input -> input.copyTo(output) }
        } ?: throw IOException("Could not open the destination file.")
        if (bytes != file.length()) throw IOException("The copy was incomplete.")
      } catch (error: Exception) {
        runCatching { DocumentsContract.deleteDocument(resolver, written) }
        throw error
      }
    }
  }
}
