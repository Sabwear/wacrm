import type { SVGProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Clean geometric WhatsApp speech-bubble + phone handset vector icon.
 * Accepts className/size props matching Lucide icons so it drops directly
 * into navigation rows, status pills, buttons, and empty states.
 */
export function WhatsAppIcon({
  className,
  ...props
}: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="currentColor"
      aria-hidden="true"
      className={cn("size-4 shrink-0", className)}
      {...props}
    >
      <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.46 1.32 4.96L2.05 22l5.26-1.38c1.45.79 3.08 1.21 4.73 1.21 5.46 0 9.91-4.45 9.91-9.91C21.95 6.45 17.5 2 12.04 2zm0 18.15c-1.48 0-2.93-.4-4.2-1.15l-.3-.18-3.12.82.83-3.04-.19-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.24 8.24-8.24 4.54 0 8.24 3.7 8.24 8.24 0 4.54-3.7 8.24-8.24 8.24zm4.52-6.17c-.25-.12-1.47-.72-1.7-.81-.23-.08-.39-.12-.56.12-.17.25-.64.81-.79.97-.14.17-.29.19-.54.06-.25-.12-1.05-.39-2-1.23-.74-.66-1.24-1.47-1.38-1.72-.15-.25-.02-.38.11-.51.11-.11.25-.29.37-.43.12-.15.17-.25.25-.42.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.4-.41-.56-.42h-.48c-.17 0-.43.06-.66.31-.23.25-.87.85-.87 2.07 0 1.22.89 2.4 1.01 2.56.12.17 1.75 2.67 4.24 3.75.59.26 1.05.41 1.41.52.59.19 1.13.16 1.56.1.48-.07 1.47-.6 1.67-1.18.21-.58.21-1.07.15-1.18-.06-.1-.23-.17-.48-.29z" />
    </svg>
  );
}

const MARK_SIZE = {
  sm: "h-8 w-8 rounded-lg",
  md: "h-10 w-10 rounded-xl",
  lg: "h-14 w-14 rounded-2xl",
} as const;

const ICON_SIZE = {
  sm: "size-4.5",
  md: "size-5.5",
  lg: "size-8",
} as const;

/**
 * Signature WhatsApp Business CRM brand badge — crisp emerald tile with
 * subtle inner specular highlight and the WhatsApp emblem.
 */
export function WhatsAppLogoMark({
  size = "sm",
  className,
}: {
  size?: keyof typeof MARK_SIZE;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative flex shrink-0 items-center justify-center bg-gradient-to-br from-[#25D366] to-[#128C7E] text-white shadow-sm ring-1 ring-white/20 inset-shadow-xs",
        MARK_SIZE[size],
        className,
      )}
    >
      <WhatsAppIcon className={ICON_SIZE[size]} />
    </div>
  );
}
