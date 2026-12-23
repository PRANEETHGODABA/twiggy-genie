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
    `apple-btn flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium min-h-[36px] ${
      active
        ? "bg-white text-slate-900 shadow-sm dark:bg-slate-800 dark:text-white"
        : "text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white"
    }`;

  const mobileNavClass = (active: boolean) =>
    `apple-btn flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-full px-2 text-xs font-medium ${
      active
        ? "bg-white text-brand-700 shadow-sm dark:bg-slate-800 dark:text-brand-300"
        : "text-slate-600 dark:text-slate-400"
    }`;

  return (
    <header className="apple-glass sticky top-0 z-30 border-b">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between px-4 sm:px-6">
        <div className="flex items-center gap-5">
          <Link
            href={token ? "/chat" : "/login"}
            className="apple-btn flex items-center gap-2.5 font-semibold tracking-[-0.02em] text-slate-900 dark:text-white"
          >
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-600 text-white shadow-sm">
              <Sparkles className="h-4 w-4" />
            </span>
            <span className="text-[15px]">Twiggy Genie</span>
          </Link>

          {token && (
            <nav
              aria-label="Primary"
              className="apple-surface-subtle hidden items-center gap-0.5 rounded-full p-1 sm:flex"
            >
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
        </div>

        <div className="flex items-center gap-2">
          {rightSlot}
          {token && (fullName || email) && (
            <span
              title={email ?? undefined}
              className="apple-surface-subtle hidden max-w-[200px] truncate rounded-full px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 md:inline-block"
            >
              {fullName ? `${fullName} · ${email ?? ""}` : email}
            </span>
          )}
          <button
            type="button"
            onClick={toggleTheme}
            aria-label="Toggle theme"
            className="apple-btn apple-hairline flex h-10 w-10 items-center justify-center rounded-full border bg-white/80 text-slate-700 hover:bg-white dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-slate-800 sm:h-9 sm:w-9"
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </button>
          {token && (
            <button
              type="button"
              onClick={handleLogout}
              aria-label="Log out"
              className="apple-btn apple-hairline flex h-10 items-center gap-1.5 rounded-full border bg-white/80 px-3.5 text-xs font-medium text-slate-700 hover:bg-white dark:bg-slate-900/70 dark:text-slate-300 dark:hover:bg-slate-800 sm:h-9"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Logout</span>
            </button>
          )}
        </div>
      </div>

      {token && (
        <nav
          aria-label="Mobile"
          className="apple-hairline border-t px-4 py-2 sm:hidden"
        >
          <div className="apple-surface-subtle flex items-center gap-1 rounded-full p-1">
            <Link href="/chat" className={mobileNavClass(pathname === "/chat")}>
              <MessageSquare className="h-3.5 w-3.5" />
              Chat
            </Link>
            <Link
              href="/orders"
              className={mobileNavClass(pathname === "/orders" || pathname.startsWith("/orders/"))}
            >
              <ReceiptText className="h-3.5 w-3.5" />
              Orders
            </Link>
            <Link href="/profile" className={mobileNavClass(pathname === "/profile")}>
              <User className="h-3.5 w-3.5" />
              Profile
            </Link>
          </div>
        </nav>
      )}
    </header>
  );
}
