import ExpoModulesCore
import UIKit

public final class DocaFileExportModule: Module {
  private var exportDelegate: ExportDelegate?

  public func definition() -> ModuleDefinition {
    Name("DocaFileExport")

    AsyncFunction("exportFilesAsync") { (sources: [String], promise: Promise) in
      guard self.exportDelegate == nil,
            let cachePath = self.appContext?.fileSystem?.cachesDirectory,
            let presenter = self.appContext?.utilities?.currentViewController()
      else {
        throw FileExportException()
      }

      let cache = URL(fileURLWithPath: cachePath)
        .appendingPathComponent("doca-folder-transfers", isDirectory: true)
        .resolvingSymlinksInPath()
      let files = try sources.map { source in
        guard let url = URL(string: source), url.isFileURL else {
          throw FileExportException()
        }
        let file = url.resolvingSymlinksInPath()
        guard file.path.hasPrefix(cache.path + "/"),
              try file.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true
        else {
          throw FileExportException()
        }
        return file
      }
      guard !files.isEmpty else {
        throw FileExportException()
      }

      let delegate = ExportDelegate { [weak self] count in
        self?.exportDelegate = nil
        promise.resolve(count)
      }
      self.exportDelegate = delegate
      let picker = UIDocumentPickerViewController(forExporting: files, asCopy: true)
      picker.delegate = delegate
      picker.presentationController?.delegate = delegate
      presenter.present(picker, animated: true)
    }.runOnQueue(.main)
  }
}

private final class FileExportException: Exception {
  override var reason: String { "The selected files cannot be exported." }
}

private final class ExportDelegate: NSObject, UIDocumentPickerDelegate, UIAdaptivePresentationControllerDelegate {
  private var completion: ((Int) -> Void)?

  init(completion: @escaping (Int) -> Void) {
    self.completion = completion
  }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    finish(urls.count)
  }

  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
    finish(0)
  }

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    finish(0)
  }

  private func finish(_ count: Int) {
    let callback = completion
    completion = nil
    callback?(count)
  }
}
