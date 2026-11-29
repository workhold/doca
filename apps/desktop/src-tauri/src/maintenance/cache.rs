use super::{CacheResult, CacheSelection};
use tauri::{AppHandle, WebviewWindow};

#[cfg(target_os = "macos")]
mod platform {
    use super::*;
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSArray, NSDate, NSSet, NSUUID};
    use objc2_web_kit::{
        WKWebsiteDataStore, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeFetchCache,
        WKWebsiteDataTypeMemoryCache,
    };
    use std::{cell::Cell, ptr::NonNull, rc::Rc, time::Duration};
    use tauri::Manager;
    use tokio::sync::oneshot;

    async fn visit_stores(app: &AppHandle, clear: Option<CacheSelection>) -> Result<usize, String> {
        let (send, receive) = oneshot::channel();
        app.run_on_main_thread(move || {
            let marker =
                MainThreadMarker::new().expect("WebKit data stores require the main thread");
            let response = Rc::new(Cell::new(Some(send)));
            let loaded = RcBlock::new(move |identifiers: NonNull<NSArray<NSUUID>>| {
                // WebKit supplies these identifiers for this app's existing stores.
                let identifiers = unsafe { identifiers.as_ref() };
                let total = identifiers.len() + 1;
                let Some(selection) = clear else {
                    if let Some(send) = response.take() {
                        let _ = send.send(total);
                    }
                    return;
                };
                let mut types = Vec::new();
                unsafe {
                    if selection.resources {
                        types.extend([WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache]);
                    }
                    if selection.site_storage {
                        types.push(WKWebsiteDataTypeFetchCache);
                    }
                }
                let types = NSSet::from_slice(&types);
                let date = NSDate::distantPast();
                let remaining = Rc::new(Cell::new(total));
                let stores =
                    std::iter::once(unsafe { WKWebsiteDataStore::defaultDataStore(marker) }).chain(
                        identifiers.iter().map(|identifier| unsafe {
                            WKWebsiteDataStore::dataStoreForIdentifier(&identifier, marker)
                        }),
                    );
                for store in stores {
                    let remaining = remaining.clone();
                    let response = response.clone();
                    // Each completion shares the counter and keeps its store alive.
                    let retained = store.clone();
                    let done = RcBlock::new(move || {
                        let _keep_alive = &retained;
                        let left = remaining.get() - 1;
                        remaining.set(left);
                        if left == 0 {
                            if let Some(send) = response.take() {
                                let _ = send.send(total);
                            }
                        }
                    });
                    unsafe {
                        store.removeDataOfTypes_modifiedSince_completionHandler(
                            &types, &date, &done,
                        );
                    }
                }
            });
            unsafe { WKWebsiteDataStore::fetchAllDataStoreIdentifiers(&loaded, marker) };
        })
        .map_err(|error| error.to_string())?;
        tokio::time::timeout(Duration::from_secs(30), receive)
            .await
            .map_err(|_| "WebKit cache operation timed out".to_string())?
            .map_err(|error| error.to_string())
    }

    pub(crate) async fn count(app: &AppHandle) -> Result<usize, String> {
        visit_stores(app, None).await
    }

    pub(crate) async fn clear(
        window: &WebviewWindow,
        selection: CacheSelection,
    ) -> Result<CacheResult, String> {
        let cleared = visit_stores(window.app_handle(), Some(selection)).await?;
        Ok(CacheResult { cleared, failed: 0 })
    }
}

#[cfg(target_os = "windows")]
mod platform {
    use super::*;
    use std::{io::ErrorKind, os::windows::fs::MetadataExt, path::PathBuf, time::Duration};
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    use tokio::sync::oneshot;
    use webview2_com::{
        ClearBrowsingDataCompletedHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Profile2, ICoreWebView2_13, COREWEBVIEW2_BROWSING_DATA_KINDS,
            COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE,
            COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
        },
    };
    use windows_core::Interface;

    async fn workspace_profiles(app: &AppHandle) -> Result<Vec<PathBuf>, String> {
        const REPARSE_POINT: u32 = 0x400;
        let root = crate::workspace_webviews_dir(app)?;
        let metadata = match tokio::fs::symlink_metadata(&root).await {
            Ok(metadata) => metadata,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(Vec::new()),
            Err(error) => return Err(error.to_string()),
        };
        if !metadata.is_dir() || metadata.file_attributes() & REPARSE_POINT != 0 {
            return Err("Invalid workspace WebView directory".into());
        }
        let mut directories = Vec::new();
        let mut entries = tokio::fs::read_dir(root)
            .await
            .map_err(|error| error.to_string())?;
        while let Some(entry) = entries
            .next_entry()
            .await
            .map_err(|error| error.to_string())?
        {
            let name = entry.file_name();
            let Some(name) = name.to_str() else { continue };
            if name.len() == 64 && name.bytes().all(|byte| byte.is_ascii_hexdigit()) {
                let metadata = tokio::fs::symlink_metadata(entry.path())
                    .await
                    .map_err(|error| error.to_string())?;
                if metadata.is_dir() && metadata.file_attributes() & REPARSE_POINT == 0 {
                    directories.push(entry.path());
                }
            }
        }
        Ok(directories)
    }

    pub(crate) async fn count(app: &AppHandle) -> Result<usize, String> {
        Ok(workspace_profiles(app).await?.len() + 1)
    }

    async fn clear_profile(
        window: &WebviewWindow,
        kinds: COREWEBVIEW2_BROWSING_DATA_KINDS,
    ) -> Result<(), String> {
        let (send, receive) = oneshot::channel();
        window
            .with_webview(move |webview| {
                // WebView2 controller and COM profile calls are confined to the UI thread.
                let profile = unsafe {
                    webview
                        .controller()
                        .CoreWebView2()
                        .and_then(|webview| webview.cast::<ICoreWebView2_13>())
                        .and_then(|webview| webview.Profile())
                        .and_then(|profile| profile.cast::<ICoreWebView2Profile2>())
                };
                let profile = match profile {
                    Ok(profile) => profile,
                    Err(error) => {
                        let _ = send.send(Err(error.to_string()));
                        return;
                    }
                };
                let callback = ClearBrowsingDataCompletedHandler::create(Box::new(move |result| {
                    let _ = send.send(result.map_err(|error| error.to_string()));
                    Ok(())
                }));
                if let Err(error) = unsafe { profile.ClearBrowsingData(kinds, &callback) } {
                    eprintln!("doca-desktop: could not clear WebView2 cache: {error}");
                }
            })
            .map_err(|error| error.to_string())?;
        tokio::time::timeout(Duration::from_secs(30), receive)
            .await
            .map_err(|_| "WebView2 cache operation timed out".to_string())?
            .map_err(|error| error.to_string())?
    }

    pub(crate) async fn clear(
        window: &WebviewWindow,
        selection: CacheSelection,
    ) -> Result<CacheResult, String> {
        let app = window.app_handle();
        let directories = workspace_profiles(app).await?;
        let mut kinds = COREWEBVIEW2_BROWSING_DATA_KINDS(0);
        if selection.resources {
            kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE;
        }
        if selection.site_storage {
            kinds |= COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE;
        }
        let total = directories.len() + 1;
        let shared = app
            .get_webview_window("main")
            .unwrap_or_else(|| window.clone());
        let mut cleared = usize::from(clear_profile(&shared, kinds).await.is_ok());
        for directory in directories {
            // Attach a hidden blank view to the same profile regardless of whether
            // a workspace currently has a window. Open tabs stay mounted.
            let blank = WebviewUrl::External(url::Url::parse("about:blank").unwrap());
            match WebviewWindowBuilder::new(
                app,
                format!("cache-profile-{}", uuid::Uuid::new_v4()),
                blank,
            )
            .visible(false)
            .focused(false)
            .skip_taskbar(true)
            .data_directory(directory)
            .build()
            {
                Ok(profile) => {
                    if clear_profile(&profile, kinds).await.is_ok() {
                        cleared += 1;
                    }
                    let _ = profile.destroy();
                }
                Err(error) => {
                    eprintln!("doca-desktop: could not open a WebView2 cache profile: {error}")
                }
            }
        }
        Ok(CacheResult {
            cleared,
            failed: total - cleared,
        })
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
mod platform {
    use super::*;

    pub(crate) async fn count(_: &AppHandle) -> Result<usize, String> {
        Err("Desktop cache controls are unavailable on this platform".into())
    }

    pub(crate) async fn clear(_: &WebviewWindow, _: CacheSelection) -> Result<CacheResult, String> {
        Err("Desktop cache controls are unavailable on this platform".into())
    }
}

pub(super) use platform::{clear, count};
