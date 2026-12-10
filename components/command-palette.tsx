import { useEffect, useState, type ComponentProps } from "react";
import type { PaletteDialog } from "./command-palette-dialog";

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
      () => { if (active) onOpenChange(false); },
    );
    return () => { active = false; };
  }, [open, Dialog, onOpenChange]);

  return open && Dialog ? <Dialog onOpenChange={onOpenChange} {...props} /> : null;
}
