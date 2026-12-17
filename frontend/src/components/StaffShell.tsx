import type { ReactNode } from "react";
import { LogOut, RefreshCw, Shield, WalletCards } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import type { Account } from "../api";

export interface StaffNavItem {
  id: string;
  label: string;
  icon: LucideIcon;
}

interface StaffShellProps {
  account: Account;
  roleLabel: string;
  activeView: string;
  navigation: StaffNavItem[];
  isRefreshing: boolean;
  onNavigate: (view: string) => void;
  onRefresh: () => void;
  onSignOut: () => void;
  children: ReactNode;
}

export default function StaffShell({
  account,
  roleLabel,
  activeView,
  navigation,
  isRefreshing,
  onNavigate,
  onRefresh,
  onSignOut,
  children,
}: StaffShellProps) {
  const activeLabel =
    navigation.find((item) => item.id === activeView)?.label ?? roleLabel;

  return (
    <div className="staff-layout">
      <aside className="staff-sidebar">
        <a className="brand staff-brand" href="/" aria-label="PayLink home">
          <span className="brand-mark">
            <WalletCards size={21} />
          </span>
          <span>paylink</span>
        </a>

        <div className="staff-sidebar-label">WORKSPACE</div>
        <nav className="staff-nav" aria-label={`${roleLabel} navigation`}>
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                aria-current={activeView === item.id ? "page" : undefined}
                className={`staff-nav-item ${activeView === item.id ? "staff-nav-active" : ""}`}
                key={item.id}
                onClick={() => onNavigate(item.id)}
                type="button"
              >
                <Icon size={18} strokeWidth={1.8} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="staff-sidebar-bottom">
          <div className="staff-role-card">
            <span className="staff-role-icon">
              <Shield size={17} />
            </span>
            <span>
              <small>SIGNED IN AS</small>
              <strong>{roleLabel}</strong>
            </span>
          </div>
          <div className="staff-profile">
            <span className="avatar">{initials(account.name)}</span>
            <span className="staff-profile-copy">
              <strong>{account.name}</strong>
              <small>{account.email}</small>
            </span>
          </div>
          <button className="staff-signout" onClick={onSignOut} type="button">
            <LogOut size={17} />
            Sign out
          </button>
        </div>
      </aside>

      <main className="staff-main">
        <header className="staff-topbar">
          <div className="staff-breadcrumb">
            <span>{roleLabel}</span>
            <span className="staff-breadcrumb-divider">/</span>
            <strong>{activeLabel}</strong>
          </div>
          <div className="staff-topbar-actions">
            <span className="staff-secure-label">
              <span /> Secure workspace
            </span>
            <button
              aria-label="Refresh workspace"
              className="icon-button staff-refresh"
              disabled={isRefreshing}
              onClick={onRefresh}
              type="button"
            >
              <RefreshCw className={isRefreshing ? "spin" : ""} size={17} />
            </button>
            <span className="staff-mobile-avatar avatar">
              {initials(account.name)}
            </span>
          </div>
        </header>

        <section className="staff-content">{children}</section>

        <footer className="staff-footer">
          <span>PAYLINK OPERATIONS</span>
          <span>Every action is recorded for accountability.</span>
        </footer>
      </main>
    </div>
  );
}

export function initials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0] ?? "")
    .join("")
    .toUpperCase();
}
