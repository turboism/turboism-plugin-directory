"use client";

import * as React from "react";
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog";

function mergeClassName<State>(
  base: string,
  className?: string | ((state: State) => string | undefined),
): string | ((state: State) => string) {
  const stripConflictingZ = (baseClasses: string, extraClasses?: string) => {
    if (!extraClasses || !/(?:^|\s)!?z-(?:\[[^\]]+\]|\w+)/.test(extraClasses)) {
      return baseClasses;
    }
    return baseClasses.replace(/(?:^|\s)z-\[100\](?=\s|$)/g, " ").trim();
  };

  if (typeof className === "function") {
    return (state: State) => {
      const resolved = className(state);
      return [stripConflictingZ(base, resolved), resolved].filter(Boolean).join(" ");
    };
  }
  return [stripConflictingZ(base, className), className].filter(Boolean).join(" ");
}

function cn(...classes: Array<string | undefined | false | null>) {
  return classes.filter(Boolean).join(" ");
}

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({
  className,
  variant = "default",
  ...props
}: DialogPrimitive.Backdrop.Props & { variant?: "default" | "lightbox" }) {
  const backdropTone = variant === "lightbox" ? "bg-slate-950/90" : "bg-black/40";
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      className={mergeClassName(
        `fixed inset-0 z-[100] ${backdropTone} transition-opacity duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0`,
        className,
      )}
      {...props}
    />
  );
}

function DialogViewport({ className, ...props }: DialogPrimitive.Viewport.Props) {
  return (
    <DialogPrimitive.Viewport
      data-slot="dialog-viewport"
      className={mergeClassName(
        "fixed inset-0 z-[100] flex items-center justify-center p-4",
        className,
      )}
      {...props}
    />
  );
}

function DialogContent({
  className,
  overlayClassName,
  viewportClassName,
  children,
  ...props
}: DialogPrimitive.Popup.Props & {
  overlayClassName?: string;
  viewportClassName?: string;
}) {
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} />
      <DialogViewport className={viewportClassName}>
        <DialogPrimitive.Popup
          data-slot="dialog-content"
          className={mergeClassName(
            "relative z-[100] w-full max-w-sm rounded-2xl border border-[var(--tb-border)] bg-white p-6 shadow-xl transition duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogViewport>
    </DialogPortal>
  );
}

function DialogLightboxContent({
  className,
  overlayClassName,
  viewportClassName,
  onTouchStart,
  onTouchEnd,
  children,
  ...props
}: DialogPrimitive.Popup.Props & {
  overlayClassName?: string;
  viewportClassName?: string;
}) {
  return (
    <DialogPortal>
      <DialogOverlay variant="lightbox" className={overlayClassName} />
      <DialogViewport
        className={mergeClassName("p-4 sm:p-8", viewportClassName) as string}
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
      >
        <DialogPrimitive.Popup
          data-slot="dialog-lightbox-content"
          className={mergeClassName(
            "pointer-events-none relative z-[100] flex max-h-[90vh] max-w-[min(92vw,72rem)] flex-col items-center outline-none transition duration-150 data-ending-style:opacity-0 data-starting-style:opacity-0",
            className,
          )}
          {...props}
        >
          {children}
        </DialogPrimitive.Popup>
      </DialogViewport>
    </DialogPortal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div data-slot="dialog-header" className={cn("flex flex-col gap-1.5", className)} {...props} />
  );
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-col-reverse gap-2 sm:flex-row sm:justify-end", className)}
      {...props}
    />
  );
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={mergeClassName("text-base font-semibold text-[var(--tb-ink)]", className)}
      {...props}
    />
  );
}

function DialogDescription({ className, ...props }: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={mergeClassName("text-sm text-[var(--tb-muted)]", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogPortal,
  DialogClose,
  DialogOverlay,
  DialogViewport,
  DialogContent,
  DialogLightboxContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
