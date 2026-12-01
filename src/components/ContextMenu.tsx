import { isTauri } from "@tauri-apps/api/core";
import { useEffect } from "react";
import { create } from "zustand";

export interface MenuItem {
  label?: string;
  onClick?: () => void;
  danger?: boolean;
  disabled?: boolean;
  sep?: boolean;
  checked?: boolean;
}

const useMenu = create<{ x: number; y: number; items: MenuItem[] | null }>(() => ({ x: 0, y: 0, items: null }));

type NativeMenu = import("@tauri-apps/api/menu").Menu;
let native: NativeMenu | null = null;
let nativeTimer: ReturnType<typeof setTimeout> | undefined;

/** Pops up a real macOS menu. Menus are Rust resources, so at most one is kept alive and it is freed shortly after use. */
async function showNativeMenu(x: number, y: number, items: MenuItem[]) {
  const { Menu } = await import("@tauri-apps/api/menu");
  const { LogicalPosition } = await import("@tauri-apps/api/dpi");
  clearTimeout(nativeTimer);
  await native?.close().catch(() => {});
  const menu = await Menu.new({
    items: items.map((it, i) =>
      it.sep
        ? { item: "Separator" as const }
        : {
            id: String(i),
            text: it.label ?? "",
            enabled: !it.disabled,
            ...(it.checked !== undefined ? { checked: it.checked } : {}),
            action: () => it.onClick?.(),
          },
    ),
  });
  native = menu;
  await menu.popup(new LogicalPosition(x, y));
  // The click handler runs while the menu is dismissing; give it a moment before freeing the menu.
  nativeTimer = setTimeout(() => {
    if (native === menu) native = null;
    void menu.close().catch(() => {});
  }, 2000);
}

export function showMenu(x: number, y: number, items: MenuItem[]) {
  if (isTauri()) {
    showNativeMenu(x, y, items).catch(() => useMenu.setState({ x, y, items }));
  } else {
    useMenu.setState({ x, y, items });
  }
}
export const showMenuAt = (e: { preventDefault: () => void; clientX: number; clientY: number }, items: MenuItem[]) => {
  e.preventDefault();
  showMenu(e.clientX, e.clientY, items);
};
/** Opens the menu under a button element. */
export const showMenuBelow = (el: HTMLElement, items: MenuItem[]) => {
  const r = el.getBoundingClientRect();
  showMenu(Math.min(r.left, window.innerWidth - 230), r.bottom + 4, items);
};

export function ContextMenuHost() {
  const { x, y, items } = useMenu();
  useEffect(() => {
    if (!items) return;
    const close = () => useMenu.setState({ items: null });
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    window.addEventListener("mousedown", close);
    window.addEventListener("blur", close);
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("mousedown", close);
      window.removeEventListener("blur", close);
      window.removeEventListener("keydown", key);
    };
  }, [items]);
  if (!items) return null;
  return (
    <div className="menu" style={{ left: Math.min(x, window.innerWidth - 230), top: Math.min(y, window.innerHeight - items.length * 30 - 20) }} onMouseDown={(e) => e.stopPropagation()}>
      {items.map((it, i) =>
        it.sep ? (
          <div key={i} className="menu-sep" />
        ) : (
          <button
            key={i}
            className={"menu-item" + (it.danger ? " danger" : "")}
            disabled={it.disabled}
            onClick={() => {
              useMenu.setState({ items: null });
              it.onClick?.();
            }}
          >
            <span className="menu-check">{it.checked ? "✓" : ""}</span>
            {it.label}
          </button>
        ),
      )}
    </div>
  );
}
