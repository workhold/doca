mod cache;

use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};
use tokio::sync::Mutex;

const RELEASES_API: &str = "https://api.github.com/repos/workhold/doca/releases";
const RELEASES_PAGE: &str = "https://github.com/workhold/doca/releases";
const DESKTOP_TAG_PREFIX: &str = "desktop-v";

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Panel {
    Cache,
    Updates,
}

impl Panel {
    fn key(self) -> &'static str {
        match self {
            Self::Cache => "cache",
            Self::Updates => "updates",
        }
    }

    fn label(self) -> &'static str {
        match self {
            Self::Cache => "desktop-cache",
            Self::Updates => "desktop-updates",
        }
    }

    fn check_window(self, window: &WebviewWindow) -> Result<(), String> {
        if window.label() == self.label() {
            Ok(())
        } else {
            Err("Desktop maintenance window required".into())
        }
    }
}

#[derive(Default)]
pub struct Maintenance {
    opening: Mutex<()>,
    clearing: Mutex<()>,
}

pub async fn show_panel(
    app: &AppHandle,
    panel: Panel,
    locale: Option<&'static str>,
    generation: uuid::Uuid,
    dark: bool,
) -> Result<(), String> {
    let maintenance = app.state::<Maintenance>();
    let _opening = maintenance.opening.lock().await;
    let window = if let Some(window) = app.get_webview_window(panel.label()) {
        let _ = window.emit("desktop-maintenance-open", locale);
        window
    } else {
        let url = format!(
            "index.html?panel={}&locale={}&version={}&appearance={}",
            panel.key(),
            locale.unwrap_or_default(),
            app.package_info().version,
            if dark { "dark" } else { "light" },
        );
        WebviewWindowBuilder::new(app, panel.label(), WebviewUrl::App(url.into()))
            .title("Doca")
            .inner_size(460.0, 410.0)
            .min_inner_size(340.0, 280.0)
            .visible(false)
            .on_document_title_changed(|window, title| {
                let _ = window.set_title(&title);
            })
            .build()
            .map_err(|error| error.to_string())?
    };
    app.state::<crate::AppState>()
        .panel_appearance
        .lock()
        .await
        .insert(panel.label(), (generation, dark));
    crate::apply_window_appearance(&window, dark);
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub(crate) struct CacheSelection {
    resources: bool,
    site_storage: bool,
}

#[derive(Serialize)]
pub(crate) struct CacheResult {
    cleared: usize,
    failed: usize,
}

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CacheInventory {
    profiles: usize,
    resource_bytes: Option<u64>,
    site_storage_bytes: Option<u64>,
}

#[tauri::command]
pub(crate) async fn desktop_cache_inventory(
    window: WebviewWindow,
) -> Result<CacheInventory, String> {
    Panel::Cache.check_window(&window)?;
    cache::inventory(&window).await
}

#[tauri::command]
pub(crate) async fn clear_desktop_caches(
    window: WebviewWindow,
    selection: CacheSelection,
) -> Result<CacheResult, String> {
    Panel::Cache.check_window(&window)?;
    if !selection.resources && !selection.site_storage {
        return Err("Select at least one cache".into());
    }
    let maintenance = window.state::<Maintenance>();
    let _clearing = maintenance.clearing.lock().await;
    cache::clear(&window, selection).await
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    draft: bool,
    prerelease: bool,
}

fn stable_version(version: &str) -> Option<Version> {
    let version = Version::parse(version).ok()?;
    (version.pre.is_empty() && version.build.is_empty()).then_some(version)
}

fn desktop_release_version(release: GitHubRelease) -> Option<Version> {
    if release.draft || release.prerelease {
        return None;
    }
    stable_version(release.tag_name.strip_prefix(DESKTOP_TAG_PREFIX)?)
}

async fn latest_desktop_release() -> Result<Version, String> {
    const PAGE_SIZE: usize = 100;
    let client = reqwest::Client::builder()
        .user_agent(concat!("Doca-Desktop/", env!("CARGO_PKG_VERSION")))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())?;
    let mut page = 1;
    let mut newest = None;
    loop {
        let releases = client
            .get(RELEASES_API)
            .header(reqwest::header::ACCEPT, "application/vnd.github+json")
            .query(&[("per_page", PAGE_SIZE), ("page", page)])
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
            .map_err(|error| error.to_string())?
            .json::<Vec<GitHubRelease>>()
            .await
            .map_err(|error| error.to_string())?;
        let last_page = releases.len() < PAGE_SIZE;
        newest = newest.max(
            releases
                .into_iter()
                .filter_map(desktop_release_version)
                .max(),
        );
        if last_page {
            return newest.ok_or_else(|| "No published desktop release found".into());
        }
        page += 1;
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ReleaseCheck {
    version: String,
    available: bool,
}

#[tauri::command]
pub(crate) async fn check_desktop_release(window: WebviewWindow) -> Result<ReleaseCheck, String> {
    Panel::Updates.check_window(&window)?;
    let latest = tokio::time::timeout(Duration::from_secs(12), latest_desktop_release())
        .await
        .map_err(|_| "GitHub release check timed out")??;
    Ok(ReleaseCheck {
        available: latest > window.app_handle().package_info().version,
        version: latest.to_string(),
    })
}

#[tauri::command]
pub(crate) fn open_desktop_release(
    window: WebviewWindow,
    version: Option<String>,
) -> Result<(), String> {
    Panel::Updates.check_window(&window)?;
    let address = if let Some(version) = version {
        let version = stable_version(&version).ok_or("Invalid release version")?;
        format!("{RELEASES_PAGE}/tag/{DESKTOP_TAG_PREFIX}{version}")
    } else {
        RELEASES_PAGE.into()
    };
    open::that(address).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn filters_release_channels_and_selects_the_highest_stable_desktop_version() {
        let releases = serde_json::from_value::<Vec<GitHubRelease>>(serde_json::json!([
            { "tag_name": "desktop-v2.0.0", "draft": true, "prerelease": false },
            { "tag_name": "desktop-v1.0.0-rc.1", "draft": false, "prerelease": false },
            { "tag_name": "desktop-v1.0.0", "draft": false, "prerelease": true },
            { "tag_name": "v5.0.0", "draft": false, "prerelease": false },
            { "tag_name": "dsh-v9.0.0", "draft": false, "prerelease": false },
            { "tag_name": "desktop-v0.3.9", "draft": false, "prerelease": false },
            { "tag_name": "desktop-v0.3.12", "draft": false, "prerelease": false },
            { "tag_name": "desktop-v0.3.2", "draft": false, "prerelease": false }
        ]))
        .unwrap();

        assert_eq!(
            releases
                .into_iter()
                .filter_map(desktop_release_version)
                .max(),
            Some(Version::new(0, 3, 12))
        );
    }
}
