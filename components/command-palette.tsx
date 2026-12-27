import { useEffect, useState, type ComponentProps } from "react";
import type { PaletteDialog } from "./command-palette-dialog";
import styles from "./ridge/ridge.module.css";

type CommandPaletteProps = ComponentProps<typeof PaletteDialog> & { open: boolean };

let dialogImport: Promise<typeof PaletteDialog> | undefined;

function loadDialog() {
  return dialogImport ??= import("./command-palette-dialog")
    .then(({ PaletteDialog }) => PaletteDialog)
    .catch((error: unknown) => {
      // Chromium can cache a failed module URL for the life of the document.
      dialogImport = undefined;
      throw error;
    });
}

export function CommandPalette({ open, onOpenChange, ...props }: CommandPaletteProps) {
  const [Dialog, setDialog] = useState<typeof PaletteDialog>();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const preload = () => { void loadDialog().catch(() => {}); };
    if ("requestIdleCallback" in window) {
      const id = window.requestIdleCallback(preload);
      return () => window.cancelIdleCallback(id);
    }
    const id = setTimeout(preload, 0);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!open || Dialog) return;

    let active = true;
    void loadDialog().then(
      (LoadedDialog) => { if (active) setDialog(() => LoadedDialog); },
      () => {
        if (!active) return;
        setFailed(true);
        onOpenChange(false);
      },
    );
    return () => { active = false; };
  }, [open, Dialog, onOpenChange]);

  if (Dialog) return open ? <Dialog onOpenChange={onOpenChange} {...props} /> : null;
  // Hidden during a retry, so a second failure is announced again.
  return failed && !open ? <p role="alert" className={`${styles.glass} ${styles.notice}`}>Search could not load. Try again or reload the page.</p> : null;
}
