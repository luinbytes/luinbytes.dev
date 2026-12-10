import { useEffect, useState, type ComponentProps } from "react";
import type { PaletteDialog } from "./command-palette-dialog";

type CommandPaletteProps = ComponentProps<typeof PaletteDialog> & { open: boolean };

export function CommandPalette({ open, onOpenChange, ...props }: CommandPaletteProps) {
  const [Dialog, setDialog] = useState<typeof PaletteDialog>();

  useEffect(() => {
    if (!open || Dialog) return;

    let active = true;
    void import("./command-palette-dialog").then(
      ({ PaletteDialog }) => { if (active) setDialog(() => PaletteDialog); },
      () => { if (active) onOpenChange(false); },
    );
    return () => { active = false; };
  }, [open, Dialog, onOpenChange]);

  return open && Dialog ? <Dialog onOpenChange={onOpenChange} {...props} /> : null;
}
