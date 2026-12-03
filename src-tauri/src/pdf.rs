//! PDF attachments through Apple's PDFKit: the text of each page (for search) and annotated copies.
//! Viewing is done in the web view; annotations are kept beside the file, never written into it.

use serde::Deserialize;

pub fn is_pdf(name: &str) -> bool {
    name.trim_end_matches(".enc").to_ascii_lowercase().ends_with(".pdf")
}

/// One annotation as the viewer stores it. Coordinates are PDF user space (origin bottom left).
#[derive(Deserialize)]
pub struct Mark {
    /// 1-based.
    pub page: usize,
    pub kind: String,
    /// `#rrggbb`.
    pub color: String,
    /// `[x0, y0, x1, y1]`: one per line of marked text, or the single box.
    #[serde(default)]
    pub rects: Vec<[f64; 4]>,
    pub from: Option<[f64; 2]>,
    pub to: Option<[f64; 2]>,
}

fn rgb(color: &str) -> (f64, f64, f64) {
    let hex = color.trim_start_matches('#');
    let part = |i: usize| hex.get(i..i + 2).and_then(|h| u8::from_str_radix(h, 16).ok()).unwrap_or(0) as f64 / 255.0;
    (part(0), part(2), part(4))
}

/// Text of every page, in order. A page without selectable text (a scan) is an empty string.
#[cfg(target_os = "macos")]
pub fn page_texts(bytes: &[u8]) -> Result<Vec<String>, String> {
    use objc2::AllocAnyThread;
    use objc2::rc::autoreleasepool;
    use objc2_foundation::NSData;
    use objc2_pdf_kit::PDFDocument;

    autoreleasepool(|_| unsafe {
        let doc = PDFDocument::initWithData(PDFDocument::alloc(), &NSData::with_bytes(bytes)).ok_or("not a readable PDF")?;
        if doc.isLocked() {
            return Err("this PDF is protected by a password".into());
        }
        Ok((0..doc.pageCount())
            .map(|i| doc.pageAtIndex(i).and_then(|p| p.string()).map(|s| s.to_string()).unwrap_or_default())
            .collect())
    })
}

/// The pages joined by form feeds, the form search stores. Empty if no page has any text.
pub fn indexed_text(bytes: &[u8]) -> Result<String, String> {
    let pages: Vec<String> = page_texts(bytes)?.iter().map(|p| p.replace('\x0c', " ").trim().to_string()).collect();
    Ok(if pages.iter().all(String::is_empty) { String::new() } else { pages.join("\x0c") })
}

/// A copy of the PDF with the marks written in as standard PDF annotations, readable by Preview.
#[cfg(target_os = "macos")]
pub fn annotated(bytes: &[u8], marks: &[Mark]) -> Result<Vec<u8>, String> {
    use objc2::AllocAnyThread;
    use objc2::rc::autoreleasepool;
    use objc2_app_kit::NSColor;
    use objc2_foundation::{NSData, NSPoint, NSRect, NSSize};
    use objc2_pdf_kit::*;

    let rect = |r: [f64; 4]| NSRect::new(NSPoint::new(r[0].min(r[2]), r[1].min(r[3])), NSSize::new((r[2] - r[0]).abs(), (r[3] - r[1]).abs()));

    autoreleasepool(|_| unsafe {
        let doc = PDFDocument::initWithData(PDFDocument::alloc(), &NSData::with_bytes(bytes)).ok_or("not a readable PDF")?;
        for mark in marks {
            let Some(page) = mark.page.checked_sub(1).and_then(|i| doc.pageAtIndex(i)) else { continue };
            let (r, g, b) = rgb(&mark.color);
            let add = |bounds: NSRect, kind: &PDFAnnotationSubtype, alpha: f64| {
                let a = PDFAnnotation::initWithBounds_forType_withProperties(PDFAnnotation::alloc(), bounds, kind, None);
                a.setColor(&NSColor::colorWithSRGBRed_green_blue_alpha(r, g, b, alpha));
                page.addAnnotation(&a);
                a
            };
            let thick = || {
                let border = PDFBorder::new();
                border.setLineWidth(2.0);
                border
            };
            match mark.kind.as_str() {
                "highlight" => mark.rects.iter().for_each(|&r| drop(add(rect(r), PDFAnnotationSubtypeHighlight, 0.5))),
                "underline" => mark.rects.iter().for_each(|&r| drop(add(rect(r), PDFAnnotationSubtypeUnderline, 1.0))),
                "box" => mark.rects.iter().for_each(|&r| add(rect(r), PDFAnnotationSubtypeSquare, 1.0).setBorder(Some(&thick()))),
                "arrow" => {
                    let (Some(from), Some(to)) = (mark.from, mark.to) else { continue };
                    // Room around the line for the arrow head; end points are relative to the bounds.
                    const PAD: f64 = 12.0;
                    let origin = NSPoint::new(from[0].min(to[0]) - PAD, from[1].min(to[1]) - PAD);
                    let size = NSSize::new((from[0] - to[0]).abs() + 2.0 * PAD, (from[1] - to[1]).abs() + 2.0 * PAD);
                    let a = add(NSRect::new(origin, size), PDFAnnotationSubtypeLine, 1.0);
                    a.setStartPoint(NSPoint::new(from[0] - origin.x, from[1] - origin.y));
                    a.setEndPoint(NSPoint::new(to[0] - origin.x, to[1] - origin.y));
                    a.setEndLineStyle(PDFLineStyle::ClosedArrow);
                    a.setBorder(Some(&thick()));
                }
                _ => {}
            }
        }
        doc.dataRepresentation().map(|d| d.to_vec()).ok_or_else(|| "could not write the PDF".into())
    })
}

#[cfg(not(target_os = "macos"))]
pub fn page_texts(_bytes: &[u8]) -> Result<Vec<String>, String> {
    Err("reading PDFs needs macOS".into())
}

#[cfg(not(target_os = "macos"))]
pub fn annotated(_bytes: &[u8], _marks: &[Mark]) -> Result<Vec<u8>, String> {
    Err("annotated copies need macOS".into())
}

/// A small but well-formed PDF with one line of text per page, for tests.
#[cfg(test)]
pub fn fixture(pages: &[&str]) -> Vec<u8> {
    let n = pages.len();
    let kids: Vec<String> = (0..n).map(|i| format!("{} 0 R", 4 + 2 * i)).collect();
    let mut objects = vec![
        "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
        format!("<< /Type /Pages /Kids [{}] /Count {n} >>", kids.join(" ")),
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>".to_string(),
    ];
    for (i, text) in pages.iter().enumerate() {
        let stream = if text.is_empty() { String::new() } else { format!("BT /F1 24 Tf 72 720 Td ({text}) Tj ET") };
        objects.push(format!(
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents {} 0 R >>",
            5 + 2 * i
        ));
        objects.push(format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()));
    }
    let mut out = "%PDF-1.4\n".to_string();
    let mut offsets = Vec::new();
    for (i, body) in objects.iter().enumerate() {
        offsets.push(out.len());
        out += &format!("{} 0 obj\n{body}\nendobj\n", i + 1);
    }
    let xref = out.len();
    out += &format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1);
    for o in offsets {
        out += &format!("{o:010} 00000 n \n");
    }
    out += &format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1);
    out.into_bytes()
}

#[cfg(all(test, target_os = "macos"))]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert!(is_pdf("a.PDF") && is_pdf("a.pdf.enc") && !is_pdf("a.png") && !is_pdf("pdf"));
    }

    #[test]
    fn reads_each_page_and_keeps_empty_ones_in_place() {
        let pdf = fixture(&["Alpha page", "", "Gamma page"]);
        assert_eq!(indexed_text(&pdf).unwrap(), "Alpha page\x0c\x0cGamma page");
        assert_eq!(indexed_text(&fixture(&[""])).unwrap(), "", "a scan has no text");
        assert!(indexed_text(b"not a pdf").is_err());
    }

    #[test]
    fn writes_marks_into_a_copy() {
        let pdf = fixture(&["Alpha page", "Beta page"]);
        let marks: Vec<Mark> = serde_json::from_str(
            r##"[{"page":1,"kind":"highlight","color":"#ffd60a","rects":[[72,715,200,740]]},
                 {"page":2,"kind":"arrow","color":"#ff3b30","from":[100,100],"to":[300,400]},
                 {"page":2,"kind":"box","color":"#007aff","rects":[[300,500,100,600]]},
                 {"page":9,"kind":"box","color":"#007aff","rects":[[1,1,2,2]]}]"##,
        )
        .unwrap();
        let out = annotated(&pdf, &marks).unwrap();
        let text = String::from_utf8_lossy(&out);
        for kind in ["/Highlight", "/Line", "/Square"] {
            assert!(text.contains(kind), "missing {kind}");
        }
        assert_eq!(page_texts(&out).unwrap().len(), 2);
        if let Ok(path) = std::env::var("CUB_PDF_OUT") {
            std::fs::write(path, &out).unwrap();
        }
    }
}
