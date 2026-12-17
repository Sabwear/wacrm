"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/hooks/use-auth";
import {
  ChevronDown,
  LogOut,
  Menu,
  Settings as SettingsIcon,
  User,
} from "lucide-react";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { ModeToggle } from "@/components/layout/mode-toggle";
import { WhatsAppHealthChip } from "@/components/dashboard/whatsapp-health-chip";

const headerTitleKeys: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/pipelines": "pipelines",
  "/broadcasts": "broadcasts",
  "/automations": "automations",
  "/settings": "settings",
};

const sidebarTitleKeys: Record<string, string> = {
  "/flows": "flows",
  "/agents": "aiAgents",
};

function resolveTitle(
  pathname: string,
  tHeader: ReturnType<typeof useTranslations>,
  tSidebar: ReturnType<typeof useTranslations>,
): string {
  if (headerTitleKeys[pathname]) {
    return tHeader(headerTitleKeys[pathname]);
  }
  if (sidebarTitleKeys[pathname]) {
    return tSidebar(sidebarTitleKeys[pathname]);
  }
  const sidebarMatch = Object.entries(sidebarTitleKeys).find(([path]) =>
    pathname.startsWith(path),
  );
  if (sidebarMatch) return tSidebar(sidebarMatch[1]);

  const headerMatch = Object.entries(headerTitleKeys).find(([path]) =>
    pathname.startsWith(path),
  );
  return tHeader(headerMatch ? headerMatch[1] : "dashboard");
}

interface HeaderProps {
  /** Wired to the shell's drawer state. Used only on mobile. */
  onOpenSidebar?: () => void;
}

export function Header({ onOpenSidebar }: HeaderProps) {
  const t = useTranslations("Header");
  const tSidebar = useTranslations("Sidebar");
  const pathname = usePathname();
  const { profile, signOut } = useAuth();
  const pageTitle = resolveTitle(pathname, t, tSidebar);

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="flex h-14 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/70 px-4 backdrop-blur-md lg:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="flex h-10 w-10 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>
        <h1 className="font-heading truncate text-base font-semibold tracking-tight text-foreground sm:text-lg">
          {pageTitle}
        </h1>
      </div>

      <div className="flex items-center gap-1.5 sm:gap-2.5">
        <div className="hidden md:block">
          <WhatsAppHealthChip />
        </div>

        <ModeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-2 rounded-lg border border-transparent px-1.5 py-1 transition-colors hover:border-border/70 hover:bg-muted/70 focus:bg-muted/70 focus:outline-none data-popup-open:bg-muted/70 sm:pr-2.5"
            aria-label={t("openAccountMenu")}
          >
            <Avatar className="size-7.5">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t("defaultAvatar")}
                />
              ) : null}
              <AvatarFallback className="bg-primary/15 text-xs font-semibold text-primary">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span className="hidden text-sm font-medium text-foreground sm:inline">
              {profile?.full_name ?? t("defaultUser")}
            </span>
            <ChevronDown className="hidden size-3.5 text-muted-foreground sm:inline" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="min-w-56 bg-popover text-popover-foreground ring-border"
          >
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.email ?? ""}
              </p>
            </div>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=profile"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <User className="size-4" />
              {t("menuProfile")}
            </DropdownMenuItem>
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=whatsapp"
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <SettingsIcon className="size-4" />
              {t("menuSettings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              onClick={signOut}
              className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
            >
              <LogOut className="size-4" />
              {t("menuSignOut")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  );
}
