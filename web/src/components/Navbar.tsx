"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  LogOut,
  MessageSquare,
  Moon,
  ReceiptText,
  Sparkles,
  Sun,
  User,
} from "lucide-react";
import { useAuth } from "./AuthProvider";

export function Navbar({ rightSlot }: { rightSlot?: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { email, fullName, token, theme, toggleTheme, logout } = useAuth();

  const handleLogout = () => {
    logout();
    router.push("/login");
  };

  const navLinkClass = (active: boolean) =>
    `flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-sm font-medium transition ${
      active
        ? "bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300"
        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-300 dark:hover:bg-slate-800/80 dark:hover:text-white"
    }`;

  return (
    <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/85 backdrop-blur-md dark:border-slate-800/80 dark:bg-slate-950/85">
      <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
        <div className="flex items-center gap-4 sm:gap-6">
          <Link
            href={token ? "/chat" : "/login"}
            className="flex items-center gap-2 font-semibold tracking-tight text-slate-900 dark:text-white"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-amber-500 text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-base">Twiggy Genie</span>
          </Link>

          {token && (
            <nav className="hidden items-center gap-1 sm:flex">
              <Link href="/chat" className={navLinkClass(pathname === "/chat")}>
                <MessageSquare className="h-4 w-4" />
                Chat
              </Link>
              <Link
                href="/orders"
                className={navLinkClass(pathname === "/orders" || pathname.startsWith("/orders/"))}
              >
                <ReceiptText className="h-4 w-4" />
                Orders
              </Link>
              <Link href="/profile" className={navLinkClass(pathname === "/profile")}>
                <User className="h-4 w-4" />
                Profile
              </Link>
            </nav>
          )}
        </div>

        <div className="flex items-center gap-2">
          {rightSlot}
          {token && (fullName || email) && (
            <span
              title={email ?? undefined}
              className="hidden max-w-[200px] truncate rounded-full bg-slate-100 px-3 py-1 text-xs font-medium text-slate-700 dark:bg-slate-800 dark:text-slate-300 md:inline-block"
            >
              {fullName ? `${fullName} · ${email ?? ""}` : email}
            </span>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="rounded-lg border border-slate-200 p-2 text-slate-600 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {token && (
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Log out"
              className="flex items-center gap-1.5 rounded-lg border border-slate-200 px-2.5 py-1.5 text-xs font-medium text-slate-700 transition hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          )}
        </div>
      </div>

      {token && (
        <nav className="flex items-center justify-around border-t border-slate-100 px-2 py-1 sm:hidden dark:border-slate-800/80">
          <Link href="/chat" className={navLinkClass(pathname === "/chat")}>
            <MessageSquare className="h-3.5 w-3.5" />
            Chat
          </Link>
          <Link
            href="/orders"
            className={navLinkClass(pathname === "/orders" || pathname.startsWith("/orders/"))}
          >
            <ReceiptText className="h-3.5 w-3.5" />
            Orders
          </Link>
          <Link href="/profile" className={navLinkClass(pathname === "/profile")}>
            <User className="h-3.5 w-3.5" />
            Profile
          </Link>
        </nav>
      )}
    </header>
  );
}
