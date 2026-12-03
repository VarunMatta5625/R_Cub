//! Native macOS menu bar. Every custom item emits its id on the "menu" event; the frontend decides what to do
//! (see src/lib/menu.ts). Accelerators here are mostly for display: the webview handles the same keys first.

use tauri::menu::{Menu, MenuItem, MenuItemBuilder, Submenu, SubmenuBuilder};
use tauri::{AppHandle, Runtime};

fn item<R: Runtime>(app: &AppHandle<R>, id: &str, label: &str, accel: Option<&str>) -> tauri::Result<MenuItem<R>> {
    let b = MenuItemBuilder::with_id(id, label);
    match accel {
        Some(a) => b.accelerator(a).build(app),
        None => b.build(app),
    }
}

const COLORS: [(&str, &str); 10] = [
    ("y", "Yellow"),
    ("o", "Orange"),
    ("r", "Red"),
    ("p", "Pink"),
    ("u", "Purple"),
    ("b", "Blue"),
    ("c", "Cyan"),
    ("g", "Green"),
    ("n", "Brown"),
    ("k", "Gray"),
];

fn color_menu<R: Runtime>(app: &AppHandle<R>, title: &str, prefix: &str) -> tauri::Result<Submenu<R>> {
    let mut m = SubmenuBuilder::new(app, title);
    for (i, (id, name)) in COLORS.iter().enumerate() {
        // Only the first entry (yellow highlight) carries the shortcut shown in the menu.
        let accel = if prefix == "hl" && i == 0 { Some("CmdOrCtrl+Shift+H") } else { None };
        m = m.item(&item(app, &format!("fmt:{prefix}-{id}"), name, accel)?);
    }
    m.build()
}

pub fn build<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let app_menu = SubmenuBuilder::new(app, "Cub")
        .about(None)
        .separator()
        .item(&item(app, "settings", "Settings…", Some("CmdOrCtrl+Comma"))?)
        .separator()
        .services()
        .separator()
        .hide()
        .hide_others()
        .show_all()
        .separator()
        .item(&item(app, "quit", "Quit Cub", Some("CmdOrCtrl+Q"))?)
        .build()?;

    let file = SubmenuBuilder::new(app, "File")
        .item(&item(app, "new", "New Note", Some("CmdOrCtrl+N"))?)
        .item(&item(app, "new_split", "New Note in Split", Some("CmdOrCtrl+Shift+N"))?)
        .item(&item(app, "daily", "Today's Note", Some("CmdOrCtrl+Shift+D"))?)
        .item(&item(app, "new_template", "New Note from Template…", Some("Cmd+Ctrl+N"))?)
        .item(&item(app, "save_template", "Save Note as Template…", None)?)
        .item(&item(app, "quick_open", "Open Quickly…", Some("CmdOrCtrl+J"))?)
        .separator()
        .item(&item(app, "attach_pdf", "Attach PDF…", None)?)
        .item(&item(app, "import", "Import Markdown Files…", None)?)
        .item(&item(app, "export_md", "Export as Markdown…", None)?)
        .item(&item(app, "export_html", "Export as HTML…", None)?)
        .item(&item(app, "print", "Print / Save as PDF…", Some("CmdOrCtrl+P"))?)
        .separator()
        .item(&item(app, "close", "Close Pane", Some("CmdOrCtrl+W"))?)
        .build()?;

    let edit = SubmenuBuilder::new(app, "Edit")
        .undo()
        .redo()
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item(app, "find", "Search Notes", Some("CmdOrCtrl+F"))?)
        .build()?;

    let mut heading = SubmenuBuilder::new(app, "Heading");
    for n in 1..=6 {
        heading = heading.item(&item(app, &format!("fmt:h{n}"), &format!("Heading {n}"), Some(&format!("CmdOrCtrl+{n}")))?);
    }
    let math = SubmenuBuilder::new(app, "Math and Diagrams")
        .item(&item(app, "fmt:mathInline", "Inline Math", Some("CmdOrCtrl+Shift+M"))?)
        .item(&item(app, "fmt:mathBlock", "LaTeX Block", Some("CmdOrCtrl+Alt+M"))?)
        .item(&item(app, "fmt:calc", "Calculation Block", None)?)
        .item(&item(app, "fmt:sliderPlot", "Plot with Sliders", None)?)
        .separator()
        .item(&item(app, "tpl_insert", "Insert Template…", Some("CmdOrCtrl+Shift+T"))?)
        .item(&item(app, "tpl_save", "Save Block as Template…", None)?)
        .separator()
        .item(&item(app, "fmt:tikz", "TikZ Drawing", None)?)
        .item(&item(app, "fmt:plot", "Plot (pgfplots)", None)?)
        .item(&item(app, "fmt:commutative", "Commutative Diagram", None)?)
        .item(&item(app, "fmt:circuit", "Circuit", None)?)
        .item(&item(app, "fmt:chemistry", "Chemical Structure", None)?)
        .build()?;
    let format = SubmenuBuilder::new(app, "Format")
        .item(&item(app, "fmt:bold", "Bold", Some("CmdOrCtrl+B"))?)
        .item(&item(app, "fmt:italic", "Italic", Some("CmdOrCtrl+I"))?)
        .item(&item(app, "fmt:strike", "Strikethrough", Some("CmdOrCtrl+Shift+X"))?)
        .item(&item(app, "fmt:code", "Inline Code", Some("CmdOrCtrl+E"))?)
        .item(&item(app, "fmt:link", "Link", Some("CmdOrCtrl+K"))?)
        .item(&item(app, "fmt:underline", "Underline", Some("CmdOrCtrl+U"))?)
        .item(&color_menu(app, "Highlight", "hl")?)
        .item(&color_menu(app, "Text Color", "fg")?)
        .item(&item(app, "fmt:lighter", "Lighter Shade", None)?)
        .item(&item(app, "fmt:darker", "Darker Shade", None)?)
        .item(&item(app, "fmt:superscript", "Superscript", None)?)
        .item(&item(app, "fmt:subscript", "Subscript", None)?)
        .item(&item(app, "fmt:spoiler", "Spoiler", None)?)
        .item(&item(app, "fmt:keycap", "Keycap", None)?)
        .item(&item(app, "fmt:smallcaps", "Small Caps", None)?)
        .separator()
        .item(&heading.build()?)
        .item(&item(app, "fmt:todo", "Todo", Some("CmdOrCtrl+T"))?)
        .separator()
        .item(&item(app, "fmt:callout", "Insert Callout", None)?)
        .item(&item(app, "fmt:footnote", "Insert Footnote", None)?)
        .item(&item(app, "fmt:insertTable", "Insert Table", None)?)
        .item(&item(app, "fmt:alignTable", "Align Table", Some("CmdOrCtrl+Alt+T"))?)
        .separator()
        .item(&math)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item(app, "sidebar", "Toggle Sidebar", Some("CmdOrCtrl+Alt+S"))?)
        .item(&item(app, "list", "Toggle Note List", Some("CmdOrCtrl+Alt+L"))?)
        .item(&item(app, "inspector", "Toggle Info Panel", Some("CmdOrCtrl+Shift+I"))?)
        .separator()
        .item(&item(app, "focus", "Focus Mode", Some("CmdOrCtrl+Shift+F"))?)
        .item(&item(app, "fmt:foldAll", "Fold All Headings", Some("Ctrl+Alt+["))?)
        .item(&item(app, "fmt:unfoldAll", "Unfold All", Some("Ctrl+Alt+]"))?)
        .item(&item(app, "review", "Review Flashcards", Some("CmdOrCtrl+Alt+R"))?)
        .separator()
        .item(&item(app, "split", "Split Pane", Some("CmdOrCtrl+Backslash"))?)
        .item(&item(app, "split_dir", "Switch Split Direction", Some("CmdOrCtrl+Shift+Backslash"))?)
        .item(&item(app, "pane_prev", "Previous Pane", Some("CmdOrCtrl+Alt+Left"))?)
        .item(&item(app, "pane_next", "Next Pane", Some("CmdOrCtrl+Alt+Right"))?)
        .separator()
        .fullscreen()
        .build()?;

    let note = SubmenuBuilder::new(app, "Note")
        .item(&item(app, "note_pin", "Pin / Unpin", Some("CmdOrCtrl+Shift+P"))?)
        .item(&item(app, "note_archive", "Archive / Unarchive", None)?)
        .item(&item(app, "note_lock", "Lock with Password…", None)?)
        .item(&item(app, "note_duplicate", "Duplicate", None)?)
        .separator()
        .item(&item(app, "note_trash", "Move to Trash / Restore", Some("CmdOrCtrl+Shift+Backspace"))?)
        .build()?;

    let window: Submenu<R> = SubmenuBuilder::new(app, "Window").minimize().maximize().build()?;
    let help = SubmenuBuilder::new(app, "Help").item(&item(app, "shortcuts", "Keyboard Shortcuts", None)?).build()?;

    let menu = Menu::with_items(app, &[&app_menu, &file, &edit, &format, &view, &note, &window, &help])?;
    #[cfg(target_os = "macos")]
    {
        let _ = window.set_as_windows_menu_for_nsapp();
        let _ = help.set_as_help_menu_for_nsapp();
    }
    Ok(menu)
}
