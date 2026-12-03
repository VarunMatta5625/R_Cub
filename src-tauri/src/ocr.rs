//! Text recognition for attached images using Apple's Vision framework. Results go into
//! `attachment_text` so search can find words that only appear inside pictures.

use crate::pdf;
use crate::store::Store;
use tauri::Manager;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, Sender};
use std::sync::Mutex;

/// Image types Vision can read; anything else (svg, ...) is skipped without being retried.
pub fn is_image(name: &str) -> bool {
    matches!(
        name.rsplit('.').next().map(str::to_ascii_lowercase).as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "heic" | "tif" | "tiff" | "bmp")
    )
}

/// Reads text out of an image file, top-to-bottom, one recognised line per output line.
#[cfg(target_os = "macos")]
pub fn recognize(path: &Path) -> Result<String, String> {
    use objc2::rc::autoreleasepool;
    use objc2::AllocAnyThread;
    use objc2_foundation::{NSArray, NSDictionary, NSString, NSURL};
    use objc2_vision::{VNImageRequestHandler, VNRecognizeTextRequest, VNRequest, VNRequestTextRecognitionLevel};

    autoreleasepool(|_| unsafe {
        let url = NSURL::fileURLWithPath(&NSString::from_str(&path.to_string_lossy()));
        let handler = VNImageRequestHandler::initWithURL_options(VNImageRequestHandler::alloc(), &url, &NSDictionary::new());
        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        request.setAutomaticallyDetectsLanguage(true);
        // The default ignores text shorter than ~3% of the image height, which skips most screenshots.
        request.setMinimumTextHeight(0.007);
        let requests = NSArray::from_slice(&[AsRef::<VNRequest>::as_ref(&*request)]);
        handler.performRequests_error(&requests).map_err(|e| e.localizedDescription().to_string())?;
        let mut lines = Vec::new();
        if let Some(results) = request.results() {
            for obs in results.iter() {
                if let Some(best) = obs.topCandidates(1).iter().next() {
                    lines.push(best.string().to_string());
                }
            }
        }
        Ok(lines.join("\n"))
    })
}

#[cfg(not(target_os = "macos"))]
pub fn recognize(_path: &Path) -> Result<String, String> {
    Err("text recognition needs macOS".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn image_types() {
        assert!(is_image("a.PNG") && is_image("b.jpeg") && !is_image("c.svg") && !is_image("noext"));
    }

    /// Manual check against real Vision: CUB_OCR_FIXTURE=/path/image.png CUB_OCR_EXPECT=word cargo test reads_text
    #[test]
    fn reads_text_from_a_real_image() {
        let (Ok(path), Ok(word)) = (std::env::var("CUB_OCR_FIXTURE"), std::env::var("CUB_OCR_EXPECT")) else { return };
        let text = recognize(Path::new(&path)).unwrap();
        assert!(text.to_lowercase().contains(&word.to_lowercase()), "expected {word:?} in {text:?}");
    }
}

/// Handle used by commands to ask the background worker to read a new image.
pub struct OcrQueue(Mutex<Sender<String>>);

impl OcrQueue {
    pub fn push(&self, name: String) {
        let _ = self.0.lock().unwrap_or_else(|e| e.into_inner()).send(name);
    }
}

/// Spawns the worker. It first backfills images that have no recognised text yet, then waits for new ones.
/// It runs at utility priority so typing and scrolling never compete with it.
pub fn start(app: tauri::AppHandle, dir: PathBuf) -> OcrQueue {
    let (tx, rx): (Sender<String>, Receiver<String>) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        lower_priority();
        let store = app.state::<Store>();
        for name in store.pending_ocr(&dir).unwrap_or_default() {
            process(&store, &dir, &name);
        }
        while let Ok(name) = rx.recv() {
            process(&store, &dir, &name);
        }
    });
    OcrQueue(Mutex::new(tx))
}

fn process(store: &Store, dir: &Path, name: &str) {
    let path = dir.join(name);
    let report = |e: String| {
        eprintln!("ocr: {name}: {e}");
        String::new()
    };
    let text = if !path.is_file() {
        String::new()
    } else if is_image(name) {
        recognize(&path).map(|t| t.trim().to_string()).unwrap_or_else(report)
    } else if pdf::is_pdf(name) {
        // Selectable text only, one form feed between pages. Not trimmed: the feeds count pages.
        std::fs::read(&path).map_err(|e| e.to_string()).and_then(|b| pdf::indexed_text(&b)).unwrap_or_else(report)
    } else {
        String::new()
    };
    // An empty result is stored too, so a file with no text (or an unsupported one) is not retried every launch.
    if let Err(e) = store.set_attachment_text(name, &text) {
        eprintln!("ocr: could not store text for {name}: {e}");
    }
    std::thread::sleep(std::time::Duration::from_millis(150));
}

#[cfg(target_os = "macos")]
pub(crate) fn lower_priority() {
    // QOS_CLASS_UTILITY: long-running work the user is not waiting on.
    unsafe {
        libc::pthread_set_qos_class_self_np(libc::qos_class_t::QOS_CLASS_UTILITY, 0);
    }
}
#[cfg(not(target_os = "macos"))]
pub(crate) fn lower_priority() {}
