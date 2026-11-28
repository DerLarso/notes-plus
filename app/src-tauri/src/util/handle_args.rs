use std::path::{Path, PathBuf};

use tauri::AppHandle;
use thiserror::Error;

use crate::{commands::open_and_emit, structs::Result};

#[derive(Debug, Error)]
pub enum ArgsError {
    #[error("Cannot use path as string: '{0}'")]
    InvalidPath(PathBuf), // carries the offending path now too
}

pub(crate) fn handle_args(
    app: &AppHandle,
    args: Option<Vec<String>>,
    cwd: Option<PathBuf>,
) -> Result<()> {
    let args = args.unwrap_or_else(|| std::env::args().collect());

    if args.len() <= 1 {
        return Ok(());
    }

    let base = cwd
        .or_else(|| std::env::current_dir().ok())
        .unwrap_or_default();

    let mut paths = Vec::new();
    for arg in args.iter().skip(1) {
        // Ignore CLI flags (e.g. OS/launcher flags like `--...` or `-psn_...`).
        if arg.starts_with('-') {
            continue;
        }
        let args_path = Path::new(arg);
        let path = if args_path.is_absolute() {
            args_path.to_path_buf()
        } else {
            base.join(args_path)
        };
        if path.to_str().is_none() {
            return Err(ArgsError::InvalidPath(path).into());
        }
        paths.push(path);
    }

    if !paths.is_empty() {
        open_and_emit(app, &paths);
    }

    Ok(())
}
