import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowDownRight,
  ArrowRight,
  BellRing,
  Check,
  CircleAlert,
  Clock3,
  GitCompareArrows,
  Gauge,
  History,
  LoaderCircle,
  MessageSquareText,
  RotateCw,
  ShieldCheck,
  SlidersHorizontal,
  UserRoundPlus,
  WalletCards,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  apiRequest,
  getErrorMessage,
  type Account,
  type Notification,
} from "../api";
import { formatMoney } from "./BillPaymentDialog";
import StaffShell, { type StaffNavItem } from "./StaffShell";
import AdminSupportInbox from "./AdminSupportInbox";

type AdminView =
  | "overview"
  | "limits"
  | "audit"
  | "notifications"
  | "reconciliation"
  | "support"
  | "support-team";

const navigation: StaffNavItem[] = [
  { id: "overview", label: "Overview", icon: Gauge },
  { id: "limits", label: "Payment limits", icon: SlidersHorizontal },
  { id: "audit", label: "Audit log", icon: History },
  { id: "notifications", label: "Delivery issues", icon: BellRing },
  { id: "reconciliation", label: "Reconciliation", icon: GitCompareArrows },
  { id: "support", label: "Support inbox", icon: MessageSquareText },
  { id: "support-team", label: "Support team", icon: UserRoundPlus },
];

interface DailySummary {
  date: string;
  totalPayments: number;
  failedPayments: number;
  totalAmount: string;
  totalFees: string;
  totalCommissions: string;
}

interface PaymentLimit {
  id: number;
  verificationLevel: string;
  dailyLimit: string;
  minPayment: string;
  maxPayment: string;
  isActive: boolean;
}

interface AuditLog {
  id: number;
  action: string;
  entityType: string;
  entityId: number;
  reason: string;
  createdAt: string;
  actor: {
    id: number;
    name: string;
    email: string;
    accountType: string;
  };
}

interface ReconciliationReport {
  id: number;
  status: string;
  matchedCount: number;
  mismatchedCount: number;
  createdAt: string;
  settlement: {
    providerName: string;
    fileName: string;
    settlementDate: string;
  };
}

interface LimitDraft {
  dailyLimit: string;
  minPayment: string;
  maxPayment: string;
}

interface AdminDashboardProps {
  account: Account;
  token: string;
  onSignOut: () => void;
}

export default function AdminDashboard({
  account,
  token,
  onSignOut,
}: AdminDashboardProps) {
  const [activeView, setActiveView] = useState<AdminView>("overview");
  const [summary, setSummary] = useState<DailySummary | null>(null);
  const [limits, setLimits] = useState<PaymentLimit[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [failedNotifications, setFailedNotifications] = useState<
    Notification[]
  >([]);
  const [reports, setReports] = useState<ReconciliationReport[]>([]);
  const [drafts, setDrafts] = useState<Record<number, LimitDraft>>({});
  const [savingLimitId, setSavingLimitId] = useState<number | null>(null);
  const [retryingNotificationId, setRetryingNotificationId] = useState<
    number | null
  >(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError("");

    Promise.all([
      apiRequest<DailySummary>("/admin/dashboard/daily-summary", { token }),
      apiRequest<PaymentLimit[]>("/admin/limits", { token }),
      apiRequest<{ items: AuditLog[] }>("/admin/audit-logs?page=1&limit=8", {
        token,
      }),
      apiRequest<Notification[]>("/admin/notifications/failed", { token }),
      apiRequest<ReconciliationReport[]>("/reconciliation/reports", { token }),
    ])
      .then(([daily, paymentLimits, auditPage, failed, reconciliation]) => {
        if (!active) return;
        setSummary(daily);
        setLimits(paymentLimits);
        setAuditLogs(auditPage.items);
        setFailedNotifications(failed);
        setReports(reconciliation);
        setDrafts(
          Object.fromEntries(
            paymentLimits.map((limit) => [
              limit.id,
              {
                dailyLimit: limit.dailyLimit,
                minPayment: limit.minPayment,
                maxPayment: limit.maxPayment,
              },
            ]),
          ),
        );
      })
      .catch((requestError: unknown) => {
        if (active) setError(getErrorMessage(requestError));
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token, refreshKey]);

  async function saveLimit(limit: PaymentLimit) {
    const draft = drafts[limit.id];
    if (!draft) return;
    setSavingLimitId(limit.id);
    setError("");
    setNotice("");
    try {
      const updated = await apiRequest<PaymentLimit>(
        `/admin/limits/${limit.id}`,
        {
          method: "PATCH",
          token,
          body: draft,
        },
      );
      setLimits((current) =>
        current.map((item) => (item.id === updated.id ? updated : item)),
      );
      setNotice(`${updated.verificationLevel} payment limits saved.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setSavingLimitId(null);
    }
  }

  async function retryNotification(notificationId: number) {
    setRetryingNotificationId(notificationId);
    setError("");
    setNotice("");
    try {
      await apiRequest<Notification>(
        `/admin/notifications/${notificationId}/retry`,
        { method: "POST", token },
      );
      setFailedNotifications((current) =>
        current.filter((item) => item.id !== notificationId),
      );
      setNotice(`Notification ${notificationId} queued for another attempt.`);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setRetryingNotificationId(null);
    }
  }

  return (
    <StaffShell
      account={account}
      activeView={activeView}
      isRefreshing={isLoading}
      navigation={navigation}
      onNavigate={(view) => setActiveView(view as AdminView)}
      onRefresh={() => setRefreshKey((current) => current + 1)}
      onSignOut={onSignOut}
      roleLabel="Admin"
    >
      <div className="staff-page-heading">
        <div>
          <p className="eyebrow">PAYLINK CONTROL ROOM</p>
          <h1>Operations at a glance.</h1>
          <p>
            Monitor payment health, manage risk settings, and review activity.
          </p>
        </div>
        <span className="staff-live-pill">
          <i /> Admin access active
        </span>
      </div>

      {error && (
        <div className="staff-alert staff-alert-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {notice && (
        <div className="staff-alert staff-alert-success" role="status">
          <Check size={17} /> {notice}
        </div>
      )}

      {isLoading && !summary ? (
        <div className="staff-loading">
          <LoaderCircle className="spin" size={22} />
          <span>Loading operations data…</span>
        </div>
      ) : (
        <AdminViewContent
          activeView={activeView}
          auditLogs={auditLogs}
          accountId={account.id}
          drafts={drafts}
          failedNotifications={failedNotifications}
          limits={limits}
          reports={reports}
          retryingNotificationId={retryingNotificationId}
          savingLimitId={savingLimitId}
          summary={summary}
          token={token}
          onDraftChange={(id, field, value) =>
            setDrafts((current) => ({
              ...current,
              [id]: { ...current[id], [field]: value },
            }))
          }
          onRetryNotification={retryNotification}
          onSaveLimit={saveLimit}
        />
      )}
    </StaffShell>
  );
}

function AdminViewContent({
  activeView,
  accountId,
  summary,
  limits,
  auditLogs,
  failedNotifications,
  reports,
  drafts,
  token,
  savingLimitId,
  retryingNotificationId,
  onDraftChange,
  onSaveLimit,
  onRetryNotification,
}: {
  activeView: AdminView;
  accountId: number;
  token: string;
  summary: DailySummary | null;
  limits: PaymentLimit[];
  auditLogs: AuditLog[];
  failedNotifications: Notification[];
  reports: ReconciliationReport[];
  drafts: Record<number, LimitDraft>;
  savingLimitId: number | null;
  retryingNotificationId: number | null;
  onDraftChange: (id: number, field: keyof LimitDraft, value: string) => void;
  onSaveLimit: (limit: PaymentLimit) => void;
  onRetryNotification: (id: number) => void;
}) {
  if (activeView === "support") {
    return <AdminSupportInbox accountId={accountId} token={token} />;
  }
  if (activeView === "support-team") {
    return <SupportTeamView token={token} />;
  }
  if (activeView === "limits") {
    return (
      <LimitsView
        drafts={drafts}
        limits={limits}
        savingLimitId={savingLimitId}
        onDraftChange={onDraftChange}
        onSave={onSaveLimit}
      />
    );
  }
  if (activeView === "audit") return <AuditView auditLogs={auditLogs} />;
  if (activeView === "notifications") {
    return (
      <NotificationsView
        notifications={failedNotifications}
        retryingId={retryingNotificationId}
        onRetry={onRetryNotification}
      />
    );
  }
  if (activeView === "reconciliation") {
    return <ReconciliationView reports={reports} />;
  }
  return (
    <OverviewView
      summary={summary}
      auditLogs={auditLogs.slice(0, 5)}
      limits={limits}
      failedCount={failedNotifications.length}
      reportCount={reports.length}
    />
  );
}

function OverviewView({
  summary,
  auditLogs,
  limits,
  failedCount,
  reportCount,
}: {
  summary: DailySummary | null;
  auditLogs: AuditLog[];
  limits: PaymentLimit[];
  failedCount: number;
  reportCount: number;
}) {
  return (
    <>
      <section className="staff-hero admin-hero">
        <div className="staff-hero-copy">
          <span className="staff-hero-kicker">
            <ShieldCheck size={15} /> DAILY OPERATIONS
          </span>
          <h2>Clear signals. Confident decisions.</h2>
          <p>
            Your overview for {summary?.date ?? "today"} across payments,
            settlement, and platform activity.
          </p>
        </div>
        <div className="staff-hero-art" aria-hidden="true">
          <img
            className="mascot-illustration mascot-float staff-hero-mascot"
            src="/mascots/security-shield.png"
            alt=""
          />
        </div>
      </section>

      <section className="staff-stat-grid admin-stat-grid">
        <StatCard
          icon={WalletCards}
          label="Payments today"
          value={String(summary?.totalPayments ?? 0)}
          detail={`${summary?.failedPayments ?? 0} failed or refunded`}
          tone="purple"
        />
        <StatCard
          icon={ArrowDownRight}
          label="Payment volume"
          value={formatMoney(summary?.totalAmount ?? "0.00")}
          detail="Total amount processed"
          tone="blue"
        />
        <StatCard
          icon={SlidersHorizontal}
          label="Active limit profiles"
          value={String(limits.filter((limit) => limit.isActive).length)}
          detail="Basic and verified accounts"
          tone="green"
        />
        <StatCard
          icon={BellRing}
          label="Delivery issues"
          value={String(failedCount)}
          detail="Undelivered notifications"
          tone="amber"
        />
      </section>

      <div className="staff-two-column">
        <section className="staff-panel">
          <PanelHeading
            icon={History}
            title="Latest audit activity"
            subtitle="Recent actions recorded by the platform."
            tone="purple"
          />
          {auditLogs.length === 0 ? (
            <EmptyMessage message="No audit activity to show." />
          ) : (
            <AuditList items={auditLogs} />
          )}
        </section>
        <section className="staff-panel staff-admin-summary">
          <PanelHeading
            icon={GitCompareArrows}
            title="Operations summary"
            subtitle="Daily financial and reconciliation totals."
            tone="blue"
          />
          <SummaryLine
            label="Fees earned"
            value={formatMoney(summary?.totalFees ?? "0.00")}
          />
          <SummaryLine
            label="Agent commissions"
            value={formatMoney(summary?.totalCommissions ?? "0.00")}
          />
          <SummaryLine
            label="Reconciliation reports"
            value={String(reportCount)}
          />
          <SummaryLine
            label="Active payment rules"
            value={String(limits.length)}
          />
        </section>
      </div>
    </>
  );
}

function LimitsView({
  limits,
  drafts,
  savingLimitId,
  onDraftChange,
  onSave,
}: {
  limits: PaymentLimit[];
  drafts: Record<number, LimitDraft>;
  savingLimitId: number | null;
  onDraftChange: (id: number, field: keyof LimitDraft, value: string) => void;
  onSave: (limit: PaymentLimit) => void;
}) {
  return (
    <section className="staff-limit-grid">
      {limits.map((limit) => {
        const draft = drafts[limit.id];
        if (!draft) return null;
        return (
          <article className="staff-panel staff-limit-card" key={limit.id}>
            <div className="staff-limit-card-heading">
              <span className="staff-panel-icon tone-purple">
                <ShieldCheck size={18} />
              </span>
              <div>
                <p className="eyebrow">VERIFICATION PROFILE</p>
                <h2>{limit.verificationLevel}</h2>
              </div>
              <span
                className={`staff-state-pill ${limit.isActive ? "state-active" : "state-inactive"}`}
              >
                {limit.isActive ? "Active" : "Inactive"}
              </span>
            </div>
            <div className="staff-limit-form">
              <LimitInput
                label="Daily limit"
                value={draft.dailyLimit}
                onChange={(value) =>
                  onDraftChange(limit.id, "dailyLimit", value)
                }
              />
              <div className="staff-limit-pair">
                <LimitInput
                  label="Minimum payment"
                  value={draft.minPayment}
                  onChange={(value) =>
                    onDraftChange(limit.id, "minPayment", value)
                  }
                />
                <LimitInput
                  label="Maximum payment"
                  value={draft.maxPayment}
                  onChange={(value) =>
                    onDraftChange(limit.id, "maxPayment", value)
                  }
                />
              </div>
            </div>
            <button
              className="button staff-primary-button"
              disabled={savingLimitId === limit.id}
              onClick={() => onSave(limit)}
              type="button"
            >
              {savingLimitId === limit.id ? (
                <LoaderCircle className="spin" size={16} />
              ) : (
                <Check size={16} />
              )}
              Save {limit.verificationLevel} limits
              {savingLimitId !== limit.id && <ArrowRight size={16} />}
            </button>
          </article>
        );
      })}
    </section>
  );
}

function LimitInput({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="staff-field">
      <span>{label} (EGP)</span>
      <input
        min="0"
        onChange={(event) => onChange(event.target.value)}
        required
        step="0.01"
        type="number"
        value={value}
      />
    </label>
  );
}

function AuditView({ auditLogs }: { auditLogs: AuditLog[] }) {
  return (
    <section className="staff-panel">
      <PanelHeading
        icon={History}
        title="Audit log"
        subtitle="Latest administrative and financial actions."
        tone="purple"
      />
      {auditLogs.length === 0 ? (
        <EmptyMessage message="No audit activity to show." />
      ) : (
        <AuditList items={auditLogs} />
      )}
    </section>
  );
}

function AuditList({ items }: { items: AuditLog[] }) {
  return (
    <div className="staff-audit-list">
      {items.map((item) => (
        <article className="staff-audit-row" key={item.id}>
          <span className="staff-audit-mark">
            <History size={16} />
          </span>
          <div className="staff-audit-copy">
            <strong>
              {item.action.replaceAll("_", " ").replaceAll(".", " ")}
            </strong>
            <span>
              {item.reason} · {item.entityType} #{item.entityId}
            </span>
            <small>
              {item.actor?.name ?? "System"} ·{" "}
              {item.actor?.accountType ?? "System"} ·{" "}
              {new Date(item.createdAt).toLocaleString()}
            </small>
          </div>
        </article>
      ))}
    </div>
  );
}

function NotificationsView({
  notifications,
  retryingId,
  onRetry,
}: {
  notifications: Notification[];
  retryingId: number | null;
  onRetry: (id: number) => void;
}) {
  return (
    <section className="staff-panel">
      <PanelHeading
        icon={BellRing}
        title="Delivery issues"
        subtitle="Retry undelivered customer notifications."
        tone="amber"
      />
      {notifications.length === 0 ? (
        <EmptyMessage message="All notifications are delivered. Nothing needs attention." />
      ) : (
        <div className="staff-delivery-list">
          {notifications.map((notification) => (
            <article className="staff-delivery-row" key={notification.id}>
              <span className="staff-delivery-icon">
                <BellRing size={17} />
              </span>
              <div className="staff-delivery-copy">
                <strong>
                  {notification.channel} · Notification #{notification.id}
                </strong>
                <p>{notification.message}</p>
                <small>
                  {notification.deliveryStatus} ·{" "}
                  {new Date(notification.createdAt).toLocaleString()}
                </small>
              </div>
              <button
                className="staff-outline-button"
                disabled={retryingId === notification.id}
                onClick={() => onRetry(notification.id)}
                type="button"
              >
                {retryingId === notification.id ? (
                  <LoaderCircle className="spin" size={15} />
                ) : (
                  <RotateCw size={15} />
                )}
                Retry
              </button>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ReconciliationView({ reports }: { reports: ReconciliationReport[] }) {
  return (
    <section className="staff-panel">
      <PanelHeading
        icon={GitCompareArrows}
        title="Reconciliation reports"
        subtitle="Settlement reports uploaded by operations."
        tone="blue"
      />
      {reports.length === 0 ? (
        <EmptyMessage message="No settlement reports have been uploaded." />
      ) : (
        <div className="staff-report-list">
          {reports.map((report) => (
            <article className="staff-report-row" key={report.id}>
              <span className="staff-report-icon">
                <GitCompareArrows size={17} />
              </span>
              <div>
                <strong>
                  {report.settlement.providerName} ·{" "}
                  {report.settlement.fileName}
                </strong>
                <small>
                  Settlement {report.settlement.settlementDate} ·{" "}
                  {new Date(report.createdAt).toLocaleString()}
                </small>
              </div>
              <span
                className={`staff-state-pill ${report.mismatchedCount ? "state-warning" : "state-active"}`}
              >
                {report.status}
              </span>
              <small className="staff-report-counts">
                {report.matchedCount} matched · {report.mismatchedCount} issues
              </small>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function PanelHeading({
  icon: Icon,
  title,
  subtitle,
  tone,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
  tone: string;
}) {
  return (
    <div className="staff-panel-heading">
      <span className={`staff-panel-icon tone-${tone}`}>
        <Icon size={18} />
      </span>
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}

function SummaryLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="staff-summary-line">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  detail,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  detail: string;
  tone: string;
}) {
  return (
    <article className="staff-stat-card">
      <span className={`staff-stat-icon tone-${tone}`}>
        <Icon size={18} />
      </span>
      <span className="staff-stat-label">{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </article>
  );
}

function EmptyMessage({ message }: { message: string }) {
  return (
    <div className="staff-empty-state">
      <Clock3 size={22} />
      <span>{message}</span>
    </div>
  );
}

function SupportTeamView({ token }: { token: string }) {
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [isCreating, setIsCreating] = useState(false);
  const [error, setError] = useState("");
  const [createdEmail, setCreatedEmail] = useState("");

  async function createSupportAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsCreating(true);
    setError("");
    setCreatedEmail("");
    try {
      const created = await apiRequest<Account>("/admin/support-accounts", {
        method: "POST",
        token,
        body: { name, email, phone, password },
      });
      setName("");
      setEmail("");
      setPhone("");
      setPassword("");
      setCreatedEmail(created.email);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <section className="staff-panel support-team-panel">
      <PanelHeading
        icon={UserRoundPlus}
        title="Create a Support account"
        subtitle="Only Admins can create staff accounts. Each action is recorded in the audit log."
        tone="purple"
      />
      {error && (
        <div className="staff-alert staff-alert-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {createdEmail && (
        <div className="staff-alert staff-alert-success" role="status">
          <Check size={17} /> Support account {createdEmail} is ready. Share its
          temporary password with the user through a separate secure channel.
        </div>
      )}
      <form className="staff-form support-team-form" onSubmit={createSupportAccount}>
        <label className="staff-field">
          <span>Full name</span>
          <input
            autoComplete="name"
            maxLength={120}
            onChange={(event) => setName(event.target.value)}
            required
            value={name}
          />
        </label>
        <label className="staff-field">
          <span>Email</span>
          <input
            autoComplete="email"
            maxLength={254}
            onChange={(event) => setEmail(event.target.value)}
            required
            type="email"
            value={email}
          />
        </label>
        <label className="staff-field">
          <span>Phone</span>
          <input
            autoComplete="tel"
            maxLength={20}
            onChange={(event) => setPhone(event.target.value)}
            placeholder="+201012345678"
            required
            type="tel"
            value={phone}
          />
        </label>
        <label className="staff-field">
          <span>Temporary password</span>
          <input
            autoComplete="new-password"
            maxLength={128}
            minLength={12}
            onChange={(event) => setPassword(event.target.value)}
            required
            type="password"
            value={password}
          />
        </label>
        <p className="staff-form-footnote">
          Use at least 12 characters. The password is hashed using the existing
          password hasher and is never returned or written to the audit log.
        </p>
        <button
          className="button staff-primary-button"
          disabled={isCreating}
          type="submit"
        >
          {isCreating ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <UserRoundPlus size={16} />
          )}
          Create Support account
        </button>
      </form>
    </section>
  );
}
