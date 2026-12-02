"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import {
  Bell,
  Clapperboard,
  Compass,
  LayoutDashboard,
  LineChart,
  Mic,
  Radar,
  Rocket,
  ShieldAlert,
  Sparkles,
  Users,
  Wrench,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { CalendarClock } from "lucide-react";

type AlertPreview = {
  id: string;
  type: string;
  severity: string;
  title: string;
  message: string;
  url: string | null;
  read: boolean;
  createdAt: string;
};

const NAV_ITEMS = [
  { href: "/", label: "Research Desk", icon: LayoutDashboard },
  { href: "/keywords", label: "Keywords", icon: Compass },
  { href: "/generate", label: "SEO Generator", icon: Sparkles },
  { href: "/video-generator", label: "Video Generator", icon: Clapperboard },
  { href: "/voice", label: "Voice", icon: Mic },
  { href: "/competitors", label: "Competitors", icon: Users },
  { href: "/my-channel", label: "My Channel", icon: LineChart },
  { href: "/upload-timing", label: "Upload Time", icon: CalendarClock },
  { href: "/risk-scanner", label: "Risk Check", icon: ShieldAlert },
  { href: "/start", label: "Create & Upload", icon: Rocket },
  { href: "/setup", label: "Setup", icon: Wrench },
];

export function SiteNav() {
  const pathname = usePathname();
  const [unreadCount, setUnreadCount] = useState(0);
  const [alerts, setAlerts] = useState<AlertPreview[]>([]);
  const [openAlerts, setOpenAlerts] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch("/api/alerts", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { unreadCount?: number; alerts?: AlertPreview[] } | null) => {
        if (cancelled || !body) return;
        setUnreadCount(body.unreadCount ?? 0);
        setAlerts((body.alerts ?? []).slice(0, 8));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [pathname]);

  async function markAllRead() {
    setUnreadCount(0);
    setAlerts((current) => current.map((a) => ({ ...a, read: true })));
    await fetch("/api/alerts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "mark_read" }),
    }).catch(() => undefined);
  }

  return (
    <nav className="relative z-30 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-panel/90 px-4 py-2.5 backdrop-blur">
      <div className="flex flex-wrap items-center gap-1.5">
        <Link
          href="/"
          className="mr-2 flex items-center gap-2 rounded-full px-2 py-1 text-lime transition hover:opacity-90"
        >
          <Radar className="h-4 w-4" />
          <span className="text-xs font-semibold uppercase tracking-[0.2em]">Rumble Radar</span>
        </Link>

        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active =
            item.href === "/"
              ? pathname === "/"
              : pathname === item.href || pathname.startsWith(`${item.href}/`);
          return (
            <Link
              key={item.href}
              href={item.href}
              className={cn(
                "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition",
                active
                  ? "bg-lime text-bg font-semibold"
                  : "border border-transparent text-muted hover:border-line hover:bg-panel-2 hover:text-ink",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              <span>{item.label}</span>
            </Link>
          );
        })}
      </div>

      <div className="flex items-center gap-2">
        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenAlerts((v) => !v)}
            className="relative flex items-center gap-1.5 rounded-full border border-line bg-panel-2/70 px-3 py-1.5 text-xs text-ink transition hover:border-lime/50"
            aria-label="Alerts feed"
          >
            <Bell className="h-3.5 w-3.5 text-lime" />
            <span>Alerts</span>
            {unreadCount > 0 ? (
              <span className="rounded-full bg-lime px-1.5 py-0.2 font-mono text-[10px] font-bold text-bg">
                {unreadCount}
              </span>
            ) : null}
          </button>

          {openAlerts ? (
            <div className="absolute right-0 mt-2 w-80 rounded-2xl border border-line bg-panel p-3 shadow-2xl sm:w-96">
              <div className="flex items-center justify-between border-b border-line pb-2">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-lime">
                  In-App Alerts Feed
                </p>
                {unreadCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => void markAllRead()}
                    className="text-xs text-muted underline hover:text-ink"
                  >
                    Mark all read
                  </button>
                ) : null}
              </div>
              <div className="mt-2 max-h-72 space-y-2 overflow-y-auto">
                {alerts.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted">
                    No alerts yet. Competitor uploads, view spikes, and 80+ niches appear here.
                  </p>
                ) : (
                  alerts.map((alert) => (
                    <div
                      key={alert.id}
                      className={cn(
                        "rounded-xl border p-2.5 text-xs",
                        alert.read ? "border-line bg-bg/50" : "border-lime/40 bg-panel-2",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="font-medium text-ink">{alert.title}</p>
                        <span className="shrink-0 font-mono text-[10px] text-muted">
                          {alert.createdAt.slice(5, 16).replace("T", " ")}
                        </span>
                      </div>
                      <p className="mt-1 text-muted">{alert.message}</p>
                      {alert.url ? (
                        <a
                          href={alert.url}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-1 inline-block text-[11px] text-lime underline"
                        >
                          Open on Rumble
                        </a>
                      ) : null}
                    </div>
                  ))
                )}
              </div>
              <div className="mt-2 border-t border-line pt-2 text-right">
                <Link
                  href="/competitors"
                  onClick={() => setOpenAlerts(false)}
                  className="text-xs text-lime underline"
                >
                  View all competitor alerts →
                </Link>
              </div>
            </div>
          ) : null}
        </div>

        <button
          type="button"
          className="rounded-full border border-line px-3 py-1.5 text-xs text-muted transition hover:border-line hover:text-ink"
          onClick={() => {
            void fetch("/api/logout", { method: "POST" }).then(() => {
              window.location.href = "/login";
            });
          }}
        >
          Sign out
        </button>
      </div>
    </nav>
  );
}
