use super::{CacheInventory, CacheResult, CacheSelection};
use tauri::WebviewWindow;

#[cfg(any(target_os = "macos", target_os = "windows"))]
mod measure;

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
    use tauri::{AppHandle, Manager};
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

    pub(crate) async fn inventory(window: &WebviewWindow) -> Result<CacheInventory, String> {
        let app = window.app_handle();
        let profiles = visit_stores(app, None).await?;
        let cache = app
            .path()
            .app_cache_dir()
            .map_err(|error| error.to_string())?
            .join("WebKit");
        let website_data = app
            .path()
            .home_dir()
            .map_err(|error| error.to_string())?
            .join("Library")
            .join("WebKit")
            .join(&app.config().identifier);
        tokio::task::spawn_blocking(move || {
            measure::webkit_inventory(&cache, &website_data, profiles)
        })
        .await
        .map_err(|error| error.to_string())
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
    use std::{
        path::{Component, PathBuf},
        time::Duration,
    };
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    use tokio::sync::oneshot;
    use webview2_com::{
        take_pwstr, ClearBrowsingDataCompletedHandler,
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment7, ICoreWebView2Profile2, ICoreWebView2_13, ICoreWebView2_2,
            COREWEBVIEW2_BROWSING_DATA_KINDS, COREWEBVIEW2_BROWSING_DATA_KINDS_CACHE_STORAGE,
            COREWEBVIEW2_BROWSING_DATA_KINDS_DISK_CACHE,
        },
    };
    use windows_core::{Interface, PWSTR};

    async fn webview2_default_paths(window: &WebviewWindow) -> Result<(PathBuf, PathBuf), String> {
        let (send, receive) = oneshot::channel();
        window
            .with_webview(move |webview| {
                let paths = (|| unsafe {
                    let core = webview.controller().CoreWebView2()?;
                    let profile = core.cast::<ICoreWebView2_13>()?.Profile()?;
                    let environment = core
                        .cast::<ICoreWebView2_2>()?
                        .Environment()?
                        .cast::<ICoreWebView2Environment7>()?;
                    let mut folder = PWSTR::null();
                    environment.UserDataFolder(&mut folder)?;
                    let folder = PathBuf::from(take_pwstr(folder));
                    let mut path = PWSTR::null();
                    profile.ProfilePath(&mut path)?;
                    Ok::<_, windows_core::Error>((folder, PathBuf::from(take_pwstr(path))))
                })();
                let _ = send.send(paths.map_err(|error| error.to_string()));
            })
            .map_err(|error| error.to_string())?;
        tokio::time::timeout(Duration::from_secs(15), receive)
            .await
            .map_err(|_| "WebView2 profile lookup timed out".to_string())?
            .map_err(|error| error.to_string())?
    }

    pub(crate) async fn inventory(window: &WebviewWindow) -> Result<CacheInventory, String> {
        let root = crate::workspace_webviews_dir(window.app_handle())?;
        let paths = webview2_default_paths(window).await;
        tokio::task::spawn_blocking(move || {
            let mut workspaces =
                measure::windows_workspace_directories(&root).map_err(|error| error.to_string())?;
            let profiles = workspaces.len() + 1;
            let unavailable = CacheInventory {
                profiles,
                ..Default::default()
            };
            let (user_data_folder, default_profile) = match paths {
                Ok(paths) => paths,
                Err(error) => {
                    eprintln!("doca-desktop: could not locate the WebView2 cache profile: {error}");
                    return Ok(unavailable);
                }
            };
            let Ok(suffix) = default_profile.strip_prefix(user_data_folder) else {
                return Ok(unavailable);
            };
            if suffix.as_os_str().is_empty()
                || !suffix
                    .components()
                    .all(|part| matches!(part, Component::Normal(_)))
            {
                return Ok(unavailable);
            }
            // All Doca workspace views use the same default WebView2 profile
            // layout relative to their individually assigned user-data folder.
            for workspace in &mut workspaces {
                workspace.push(suffix);
            }
            workspaces.push(default_profile);
            Ok(measure::webview2_inventory(&workspaces))
        })
        .await
        .map_err(|error| error.to_string())?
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
        let root = crate::workspace_webviews_dir(app)?;
        let directories =
            tokio::task::spawn_blocking(move || measure::windows_workspace_directories(&root))
                .await
                .map_err(|error| error.to_string())?
                .map_err(|error| error.to_string())?;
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

    pub(crate) async fn inventory(_: &WebviewWindow) -> Result<CacheInventory, String> {
        Err("Desktop cache controls are unavailable on this platform".into())
    }

    pub(crate) async fn clear(_: &WebviewWindow, _: CacheSelection) -> Result<CacheResult, String> {
        Err("Desktop cache controls are unavailable on this platform".into())
    }
}

pub(super) use platform::{clear, inventory};
