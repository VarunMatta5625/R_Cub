import { useEffect, useRef, useState } from "react";

/**
 * The backdrop every dialog sits in. While it is up, the rest of the window cannot take the keyboard:
 * without this, typing with a dialog open goes on editing the note behind it.
 */
export function Overlay({ className, onClose, children }: { className?: string; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  // Read while rendering, before an `autoFocus` field inside the dialog takes over.
  const [before] = useState(() => document.activeElement as HTMLElement | null);

  useEffect(() => {
    const el = ref.current!;
    const behind = [...el.parentElement!.children].filter((c) => c !== el && !c.matches(".overlay, .toast") && !c.hasAttribute("inert"));
    behind.forEach((c) => c.setAttribute("inert", ""));
    if (!el.contains(document.activeElement)) {
      const dialog = el.firstElementChild as HTMLElement;
      dialog.tabIndex = -1;
      dialog.focus();
    }
    return () => {
      behind.forEach((c) => c.removeAttribute("inert"));
      // Once the dialog is gone, hand the keyboard back, unless closing it already moved it somewhere.
      queueMicrotask(() => {
        if (!el.isConnected && document.activeElement === document.body && before?.isConnected) before.focus();
      });
    };
  }, [before]);

  return (
    <div ref={ref} className={"overlay" + (className ? " " + className : "")} onMouseDown={onClose}>
      {children}
    </div>
  );
}
