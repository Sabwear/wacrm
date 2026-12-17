import type { ReactNode } from "react";
import { CheckCheck } from "lucide-react";
import {
  WhatsAppIcon,
  WhatsAppLogoMark,
} from "@/components/icons/whatsapp-icon";

/**
 * Clean asymmetric product-framed shell for authentication screens.
 * Pairs the form card with a calm workspace column showcasing live
 * WhatsApp messaging context rather than generic floating-card chrome.
 */
export function AuthShell({ children }: { children: ReactNode }) {
  return (
    <div className="relative flex min-h-screen items-center justify-center bg-background px-4 py-10">
      <div className="grid w-full max-w-4xl items-center gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-12">
        {/* Left column — workspace preview (desktop) */}
        <div className="hidden flex-col gap-6 lg:flex">
          <div className="flex items-center gap-3">
            <WhatsAppLogoMark size="md" />
            <div>
              <p className="font-heading text-lg font-semibold tracking-tight text-foreground">
                wacrm
              </p>
              <p className="text-xs text-muted-foreground">
                WhatsApp Business CRM
              </p>
            </div>
          </div>

          <div className="space-y-2">
            <h1 className="font-heading text-2xl font-semibold tracking-tight text-foreground">
              Every customer conversation, pipeline deal, and broadcast in one workspace.
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground">
              Built on the official Meta WhatsApp Cloud API with shared team inboxes,
              automated flows, and AI-assisted replies.
            </p>
          </div>

          {/* Realistic WhatsApp thread preview card */}
          <div className="rounded-2xl border border-border/80 bg-card p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between border-b border-border/70 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-primary/15 text-xs font-semibold text-primary">
                  SL
                </div>
                <div>
                  <p className="text-xs font-semibold text-foreground">
                    Sara Lin
                  </p>
                  <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                    <WhatsAppIcon className="size-3 text-[#25D366]" />
                    +1 (415) 890-4312
                  </p>
                </div>
              </div>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-medium text-emerald-600 dark:text-emerald-400">
                24h window open
              </span>
            </div>

            <div className="space-y-2.5">
              <div className="max-w-[82%] rounded-2xl rounded-bl-sm bg-muted px-3 py-2 text-xs leading-relaxed text-foreground">
                Hi! Can we upgrade our team plan to 10 WhatsApp agents before Monday?
                <span className="mt-1 block text-[10px] text-muted-foreground">
                  10:41
                </span>
              </div>

              <div className="ml-auto max-w-[85%] rounded-2xl rounded-br-sm bg-primary px-3 py-2 text-xs leading-relaxed text-primary-foreground">
                Yes — your upgrade link is active now, and all existing chats stay synced.
                <span className="mt-1 flex items-center justify-end gap-1 text-[10px] text-primary-foreground/80">
                  10:42
                  <CheckCheck className="size-3 text-sky-200" />
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Right column — focused auth card */}
        <div className="w-full">{children}</div>
      </div>
    </div>
  );
}
