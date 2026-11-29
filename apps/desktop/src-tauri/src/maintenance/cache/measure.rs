use super::CacheInventory;
use std::{
    fs::{self, Metadata},
    io::{self, ErrorKind},
    path::{Path, PathBuf},
};

fn metadata(path: &Path) -> io::Result<Option<Metadata>> {
    let value = match fs::symlink_metadata(path) {
        Ok(value) => value,
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(error),
    };
    // A Windows directory junction can redirect traversal as well.
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::fs::MetadataExt;
        if value.file_attributes() & 0x400 != 0 {
            return Ok(None);
        }
    }
    Ok((!value.file_type().is_symlink()).then_some(value))
}

fn child_directories(parent: &Path) -> io::Result<Vec<PathBuf>> {
    if !metadata(parent)?.is_some_and(|value| value.is_dir()) {
        return Ok(Vec::new());
    }
    let mut directories = Vec::new();
    for entry in fs::read_dir(parent)? {
        let path = entry?.path();
        if metadata(&path)?.is_some_and(|value| value.is_dir()) {
            directories.push(path);
        }
    }
    Ok(directories)
}

fn disk_bytes(paths: impl IntoIterator<Item = PathBuf>) -> io::Result<u64> {
    let mut pending: Vec<_> = paths.into_iter().collect();
    let mut size = 0u64;
    #[cfg(unix)]
    let mut linked_files = std::collections::HashSet::new();
    while let Some(path) = pending.pop() {
        let Some(value) = metadata(&path)? else {
            continue;
        };
        if value.is_dir() {
            match fs::read_dir(path) {
                Ok(entries) => {
                    for entry in entries {
                        pending.push(entry?.path());
                    }
                }
                // An active browser cache can remove files during a scan.
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                Err(error) => return Err(error),
            }
        } else if value.is_file() {
            #[cfg(unix)]
            {
                use std::os::unix::fs::MetadataExt;
                if value.nlink() > 1 && !linked_files.insert((value.dev(), value.ino())) {
                    continue;
                }
            }
            size = size.saturating_add(value.len());
        }
    }
    Ok(size)
}

#[cfg(target_os = "macos")]
pub(super) fn webkit_inventory(
    cache: &Path,
    website_data: &Path,
    profiles: usize,
) -> CacheInventory {
    let unavailable = CacheInventory {
        profiles,
        ..Default::default()
    };
    let Ok(stores) = child_directories(&website_data.join("WebsiteDataStore")) else {
        return unavailable;
    };
    let named_stores: Vec<_> = stores
        .into_iter()
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| uuid::Uuid::parse_str(name).is_ok())
        })
        .collect();
    if named_stores.len() + 1 != profiles {
        return unavailable;
    }
    let caches = named_stores
        .iter()
        .map(PathBuf::as_path)
        .chain(std::iter::once(cache));
    let resource_bytes = disk_bytes(caches.clone().map(|dir| dir.join("NetworkCache"))).ok();
    let site_storage_bytes = (|| {
        let mut paths: Vec<_> = caches.map(|dir| dir.join("CacheStorage")).collect();
        let origins = named_stores
            .iter()
            .map(|dir| dir.join("Origins"))
            .chain(std::iter::once(
                website_data.join("WebsiteData").join("Default"),
            ));
        // A WebKit origin cache is partitioned by top-level site and then origin.
        for root in origins {
            for site in child_directories(&root)? {
                paths.extend(
                    child_directories(&site)?
                        .into_iter()
                        .map(|origin| origin.join("CacheStorage")),
                );
            }
        }
        disk_bytes(paths)
    })()
    .ok();
    CacheInventory {
        profiles,
        resource_bytes,
        site_storage_bytes,
    }
}

#[cfg(target_os = "windows")]
pub(super) fn windows_workspace_directories(root: &Path) -> io::Result<Vec<PathBuf>> {
    Ok(child_directories(root)?
        .into_iter()
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| {
                    name.len() == 64 && name.bytes().all(|byte| byte.is_ascii_hexdigit())
                })
        })
        .collect())
}

#[cfg(target_os = "windows")]
pub(super) fn webview2_inventory(profiles: &[PathBuf]) -> CacheInventory {
    let resource_bytes = disk_bytes(
        profiles
            .iter()
            .flat_map(|profile| [profile.join("Cache"), profile.join("Code Cache")]),
    )
    .ok();
    let site_storage_bytes = (|| {
        let mut paths = Vec::new();
        for profile in profiles {
            paths.push(profile.join("Service Worker").join("CacheStorage"));
            let buckets = child_directories(&profile.join("WebStorage"))?;
            paths.extend(
                buckets
                    .into_iter()
                    .map(|bucket| bucket.join("CacheStorage")),
            );
        }
        disk_bytes(paths)
    })()
    .ok();
    CacheInventory {
        profiles: profiles.len(),
        resource_bytes,
        site_storage_bytes,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sums_cache_files_and_ignores_missing_entries() {
        let root = std::env::temp_dir().join(format!("doca-cache-size-{}", uuid::Uuid::new_v4()));
        fs::create_dir_all(root.join("items")).unwrap();
        fs::write(root.join("index"), b"123").unwrap();
        fs::write(root.join("items").join("entry"), b"1234567").unwrap();
        #[cfg(unix)]
        {
            fs::hard_link(root.join("index"), root.join("index-link")).unwrap();
            std::os::unix::fs::symlink(root.join("items"), root.join("directory-link")).unwrap();
        }
        let actual = disk_bytes([root.clone(), root.join("already-cleared")]);
        fs::remove_dir_all(root).unwrap();
        assert_eq!(actual.unwrap(), 10);
    }

    #[test]
    fn inventory_counts_only_the_selected_engine_cache_directories() {
        let root =
            std::env::temp_dir().join(format!("doca-cache-inventory-{}", uuid::Uuid::new_v4()));
        let cache = root.join("cache");
        #[cfg(target_os = "macos")]
        let paths = [
            cache.join("NetworkCache"),
            root.join("WebsiteData")
                .join("Default")
                .join("top")
                .join("origin")
                .join("CacheStorage"),
            root.join("WebsiteData").join("IndexedDB"),
        ];
        #[cfg(target_os = "windows")]
        let paths = [
            cache.join("Cache"),
            cache.join("WebStorage").join("1").join("CacheStorage"),
            cache.join("IndexedDB"),
        ];
        for (directory, bytes) in paths.iter().zip([3, 7, 100]) {
            fs::create_dir_all(directory).unwrap();
            fs::write(directory.join("entry"), vec![0u8; bytes]).unwrap();
        }
        #[cfg(target_os = "macos")]
        let inventory = webkit_inventory(&cache, &root, 1);
        #[cfg(target_os = "windows")]
        let inventory = webview2_inventory(&[cache]);
        fs::remove_dir_all(root).unwrap();
        assert_eq!(inventory.profiles, 1);
        assert_eq!(inventory.resource_bytes, Some(3));
        assert_eq!(inventory.site_storage_bytes, Some(7));
    }
}
