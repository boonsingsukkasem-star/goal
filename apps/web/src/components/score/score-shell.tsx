"use client";

import {
  Group,
  Calendar as CalendarDays,
  StatsUpSquare as ChartNoAxesCombined,
  UserCircle as CircleUserRound,
  Home,
  PageEdit as Newspaper,
  Search,
} from "iconoir-react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Suspense, type ReactNode } from "react";

import { GoalLogo } from "@/components/brand/goal-logo";
import { Button } from "@/components/ui/button";

const desktopNavigation = [
  { href: "/", label: "Scores", section: "scores" },
  { href: "/live", label: "Live", section: "live" },
  { href: "/fixtures", label: "Fixtures", section: "fixtures" },
  { href: "/news", label: "News", section: "news" },
  { href: "/compare", label: "Compare", section: "comparison" },
  { href: "/explore", label: "Explore", section: "explore" },
  { href: "/community", label: "Community", section: "community" },
] as const;

const mobileNavigation = [
  { href: "/", icon: Home, label: "สกอร์", section: "scores" },
  { href: "/fixtures", icon: CalendarDays, label: "โปรแกรม", section: "fixtures" },
  { href: "/news", icon: Newspaper, label: "ข่าว", section: "news" },
  { href: "/compare", icon: ChartNoAxesCombined, label: "เทียบ", section: "comparison" },
  { href: "/community", icon: Group, label: "ชุมชน", section: "community" },
] as const;

type SiteSection = "account" | (typeof desktopNavigation)[number]["section"];

function sectionFromPathname(pathname: string): SiteSection | null {
  const selected = desktopNavigation.find((item) => item.href === pathname);
  if (selected) return selected.section;
  if (pathname === "/account" || pathname === "/login") return "account";
  if (
    pathname.startsWith("/match/") ||
    pathname.startsWith("/league/") ||
    pathname.startsWith("/team/") ||
    pathname.startsWith("/player/")
  ) {
    return "scores";
  }
  return null;
}

type MenuProps = { active: SiteSection | null; en?: boolean };

function menuHref(path: string, en: boolean) {
  return en && ["/community", "/compare", "/explore", "/news"].includes(path)
    ? path + "?language=en"
    : path;
}

function SiteHeader({ active, en = false }: MenuProps) {
  return (
    <header className="sticky top-0 z-40 border-b-2 border-border bg-[#0d0e12]/95 backdrop-blur-xl">
      <div className="relative flex h-16 w-full items-center px-5 md:px-7">
        <Link aria-label="Goal home" className="shrink-0" href="/">
          <GoalLogo className="w-[5.75rem]" priority />
        </Link>

        <nav
          aria-label={en ? "Main navigation" : "เมนูหลัก"}
          className="absolute left-1/2 hidden h-full -translate-x-1/2 items-center gap-4 lg:flex xl:gap-7"
        >
          {desktopNavigation.map((item) => (
            <Link
              aria-current={item.section === active ? "page" : undefined}
              className={`relative flex h-full items-center px-1.5 font-headline text-sm tracking-[0.08em] uppercase transition-colors ${item.section === active ? "text-foreground after:absolute after:inset-x-0 after:bottom-[-2px] after:h-0.5 after:bg-primary" : "text-muted-foreground hover:text-foreground"}`}
              href={menuHref(item.href, en)}
              key={item.href}
            >
              {item.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2">
          <Button
            asChild
            className="lg:hidden"
            size="sm"
            variant={active === "live" ? "default" : "outline"}
          >
            <Link href="/live" aria-current={active === "live" ? "page" : undefined}>
              LIVE
            </Link>
          </Button>
          <Button
            asChild
            aria-label={en ? "Search teams, leagues and players" : "ค้นหาทีม ลีก และนักเตะ"}
            size="icon"
            variant="ghost"
            className={active === "explore" ? "text-primary" : undefined}
          >
            <Link
              href={menuHref("/explore", en)}
              aria-current={active === "explore" ? "page" : undefined}
            >
              <Search />
            </Link>
          </Button>
          <Button
            asChild
            aria-label={en ? "Account" : "บัญชีผู้ใช้"}
            className={active === "account" ? "border-primary text-primary" : undefined}
            size="icon"
            variant="outline"
          >
            <Link href="/account">
              <CircleUserRound />
            </Link>
          </Button>
        </div>
      </div>
    </header>
  );
}

function MobileNavigation({ active, en = false }: MenuProps) {
  return (
    <>
      <nav
        aria-label={en ? "Mobile navigation" : "เมนูมือถือ"}
        className="fixed inset-x-0 bottom-0 z-50 grid grid-cols-5 border-t border-border bg-[#0d0e12]/95 px-1 pt-1.5 pb-[max(0.35rem,env(safe-area-inset-bottom))] backdrop-blur-xl lg:hidden"
      >
        {mobileNavigation.map((item) => (
          <Link
            aria-current={item.section === active ? "page" : undefined}
            className={`flex min-h-12 flex-col items-center justify-center gap-0.5 font-label text-[0.65rem] font-bold ${item.section === active ? "text-primary" : "text-muted-foreground"}`}
            href={menuHref(item.href, en)}
            key={item.href}
          >
            <item.icon className="size-[1.15rem]" />
            {en ? desktopNavigation.find((row) => row.href === item.href)?.label : item.label}
          </Link>
        ))}
      </nav>
    </>
  );
}

function LocalizedMenu({ active, mobile = false }: MenuProps & { mobile?: boolean }) {
  const languages = useSearchParams().getAll("language");
  const en = languages.length === 1 && languages[0] === "en";
  return mobile ? (
    <MobileNavigation active={active} en={en} />
  ) : (
    <SiteHeader active={active} en={en} />
  );
}

export function AppChrome({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const authRoute = pathname.startsWith("/login");
  const active = sectionFromPathname(pathname);
  return (
    <div className="goal-score-shell">
      <Suspense fallback={<SiteHeader active={active} />}>
        <LocalizedMenu active={active} />
      </Suspense>
      {children}
      {!authRoute && (
        <Suspense fallback={<MobileNavigation active={active} />}>
          <LocalizedMenu mobile active={active} />
        </Suspense>
      )}
    </div>
  );
}
