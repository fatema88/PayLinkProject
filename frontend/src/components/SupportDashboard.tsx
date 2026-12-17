import { useEffect, useState, type FormEvent } from "react";
import {
  Check,
  CircleAlert,
  Clock3,
  FileSearch,
  GitCompareArrows,
  LoaderCircle,
  MessageSquareText,
  ReceiptText,
  RotateCcw,
  Search,
  Shield,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  apiRequest,
  getErrorMessage,
  type Account,
} from "../api";
import { formatMoney } from "./BillPaymentDialog";
import AdminSupportInbox from "./AdminSupportInbox";
import StaffShell, { type StaffNavItem } from "./StaffShell";

type SupportView = "tickets" | "payments" | "refunds" | "reconciliation";

const navigation: StaffNavItem[] = [
  { id: "tickets", label: "Customer tickets", icon: MessageSquareText },
  { id: "payments", label: "Payment lookup", icon: FileSearch },
  { id: "refunds", label: "Refund requests", icon: RotateCcw },
  { id: "reconciliation", label: "Reconciliation", icon: GitCompareArrows },
];

interface SupportDashboardProps {
  account: Account;
  token: string;
  onSignOut: () => void;
}

interface SupportCustomer {
  id: number;
  name: string;
  email: string;
  phone: string;
  accountType: string;
  status: string;
}

interface SupportPayment {
  id: number;
  billAmount: string;
  serviceFee: string;
  totalAmount: string;
  status: string;
  rejectionReason: string | null;
  billerReference: string | null;
  createdAt: string;
  wallet: { account: SupportCustomer };
  service: { serviceName: string; biller: { name: string } };
  statusHistory?: Array<{
    oldStatus: string | null;
    newStatus: string;
    changedAt: string;
  }>;
  refundRequests?: Array<{
    id: number;
    amount: string;
    reason: string;
    status: string;
    createdAt: string;
  }>;
}

interface RefundRequest {
  id: number;
  paymentId: number;
  amount: string;
  reason: string;
  status: string;
  createdAt: string;
  payment: SupportPayment;
}

interface ReconciliationReport {
  id: number;
  status: string;
  matchedCount: number;
  mismatchedCount: number;
  differences: unknown;
  createdAt: string;
  settlement: {
    providerName: string;
    fileName: string;
    settlementDate: string;
  };
}

export default function SupportDashboard({
  account,
  token,
  onSignOut,
}: SupportDashboardProps) {
  const [activeView, setActiveView] = useState<SupportView>("tickets");
  const [refreshKey, setRefreshKey] = useState(0);

  return (
    <StaffShell
      account={account}
      activeView={activeView}
      isRefreshing={false}
      navigation={navigation}
      onNavigate={(view) => setActiveView(view as SupportView)}
      onRefresh={() => setRefreshKey((current) => current + 1)}
      onSignOut={onSignOut}
      roleLabel="Support"
    >
      <div className="staff-page-heading">
        <div>
          <p className="eyebrow">PAYLINK CUSTOMER CARE</p>
          <h1>How can we help?</h1>
          <p>Resolve customer questions and review payment operations.</p>
        </div>
        <span className="staff-live-pill">
          <i /> Support access active
        </span>
      </div>

      {activeView === "tickets" && (
        <AdminSupportInbox
          accountId={account.id}
          refreshKey={refreshKey}
          token={token}
        />
      )}
      {activeView === "payments" && (
        <PaymentLookup refreshKey={refreshKey} token={token} />
      )}
      {activeView === "refunds" && (
        <RefundReview refreshKey={refreshKey} token={token} />
      )}
      {activeView === "reconciliation" && (
        <ReconciliationReview refreshKey={refreshKey} token={token} />
      )}
    </StaffShell>
  );
}

function PaymentLookup({
  token,
  refreshKey,
}: {
  token: string;
  refreshKey: number;
}) {
  const [reference, setReference] = useState("");
  const [payments, setPayments] = useState<SupportPayment[]>([]);
  const [selected, setSelected] = useState<SupportPayment | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isUpdating, setIsUpdating] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsLoading(true);
    setError("");
    setNotice("");
    setSelected(null);
    try {
      const result = await apiRequest<SupportPayment[]>(
        `/support/payments?reference=${encodeURIComponent(reference.trim())}`,
        { token },
      );
      setPayments(result);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
      setPayments([]);
    } finally {
      setIsLoading(false);
    }
  }

  async function openPayment(paymentId: number) {
    setError("");
    try {
      setSelected(
        await apiRequest<SupportPayment>(`/support/payments/${paymentId}`, {
          token,
        }),
      );
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  async function setCustomerStatus(status: "Active" | "Blocked") {
    if (!selected) return;
    const action = status === "Blocked" ? "block" : "reactivate";
    if (!window.confirm(`Are you sure you want to ${action} this customer?`)) {
      return;
    }
    setIsUpdating(true);
    setError("");
    setNotice("");
    try {
      await apiRequest(`/support/accounts/${selected.wallet.account.id}/status`, {
        method: "PATCH",
        token,
        body: { status },
      });
      await openPayment(selected.id);
      setNotice(
        status === "Blocked"
          ? "Customer account blocked."
          : "Customer account reactivated.",
      );
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsUpdating(false);
    }
  }

  useEffect(() => {
    if (refreshKey > 0 && reference.trim()) {
      void apiRequest<SupportPayment[]>(
        `/support/payments?reference=${encodeURIComponent(reference.trim())}`,
        { token },
      )
        .then(setPayments)
        .catch((requestError: unknown) => setError(getErrorMessage(requestError)));
    }
  }, [refreshKey, reference, token]);

  return (
    <section className="staff-panel">
      <PanelHeading
        icon={FileSearch}
        title="Payment lookup"
        subtitle="Search by the reference supplied by the customer."
      />
      <form className="staff-form support-search-form" onSubmit={search}>
        <label className="staff-field">
          <span>Biller reference</span>
          <input
            autoComplete="off"
            maxLength={200}
            onChange={(event) => setReference(event.target.value)}
            placeholder="Enter a payment reference"
            required
            value={reference}
          />
        </label>
        <button className="button staff-primary-button" disabled={isLoading}>
          {isLoading ? (
            <LoaderCircle className="spin" size={16} />
          ) : (
            <Search size={16} />
          )}
          Search payments
        </button>
      </form>
      <StatusMessages error={error} notice={notice} />

      <div className="staff-support-layout support-operations-layout">
        <section className="staff-panel staff-support-list-panel">
          <PanelHeading
            icon={ReceiptText}
            title="Matching payments"
            subtitle={`${payments.length} result${payments.length === 1 ? "" : "s"}`}
          />
          {payments.length === 0 ? (
            <EmptyMessage message="Search for a reference to see matching payments." />
          ) : (
            <div className="staff-support-list">
              {payments.map((payment) => (
                <button
                  aria-current={selected?.id === payment.id ? "true" : undefined}
                  className={`staff-support-ticket ${selected?.id === payment.id ? "staff-support-ticket-active" : ""}`}
                  key={payment.id}
                  onClick={() => void openPayment(payment.id)}
                  type="button"
                >
                  <span className="staff-support-ticket-top">
                    <strong>
                      {payment.billerReference ?? `Payment #${payment.id}`}
                    </strong>
                    <StatePill value={payment.status} />
                  </span>
                  <span className="staff-support-customer">
                    {payment.wallet.account.name} ·{" "}
                    {payment.service.biller.name}
                  </span>
                  <span className="staff-support-preview">
                    {formatMoney(payment.totalAmount)} ·{" "}
                    {formatDate(payment.createdAt)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="staff-panel staff-support-thread-panel">
          {selected ? (
            <PaymentDetails
              isUpdating={isUpdating}
              payment={selected}
              onChangeStatus={setCustomerStatus}
            />
          ) : (
            <EmptyMessage message="Select a payment to review its details and customer account." />
          )}
        </section>
      </div>
    </section>
  );
}

function PaymentDetails({
  payment,
  isUpdating,
  onChangeStatus,
}: {
  payment: SupportPayment;
  isUpdating: boolean;
  onChangeStatus: (status: "Active" | "Blocked") => void;
}) {
  const customer = payment.wallet.account;
  return (
    <div className="support-detail-content">
      <PanelHeading
        icon={ReceiptText}
        title={`Payment #${payment.id}`}
        subtitle={payment.billerReference ?? "No biller reference"}
      />
      <DetailLine label="Status" value={payment.status} />
      <DetailLine
        label="Service"
        value={`${payment.service.biller.name} · ${payment.service.serviceName}`}
      />
      <DetailLine label="Customer" value={customer.name} />
      <DetailLine label="Email" value={customer.email} />
      <DetailLine label="Phone" value={customer.phone} />
      <DetailLine label="Bill amount" value={formatMoney(payment.billAmount)} />
      <DetailLine label="Service fee" value={formatMoney(payment.serviceFee)} />
      <DetailLine
        label="Total"
        value={formatMoney(payment.totalAmount)}
      />
      <DetailLine label="Created" value={formatDate(payment.createdAt)} />
      {payment.rejectionReason && (
        <DetailLine label="Reason" value={payment.rejectionReason} />
      )}
      <div className="support-detail-actions">
        <StatePill value={`Customer ${customer.status}`} />
        <button
          className="staff-outline-button"
          disabled={isUpdating}
          onClick={() =>
            onChangeStatus(
              customer.status === "Blocked" ? "Active" : "Blocked",
            )
          }
          type="button"
        >
          {isUpdating ? (
            <LoaderCircle className="spin" size={15} />
          ) : (
            <Shield size={15} />
          )}
          {customer.status === "Blocked" ? "Reactivate customer" : "Block customer"}
        </button>
      </div>
      {payment.statusHistory && payment.statusHistory.length > 0 && (
        <div className="support-history">
          <h3>Status history</h3>
          {payment.statusHistory.map((item, index) => (
            <p key={`${item.changedAt}-${index}`}>
              {item.oldStatus ?? "Created"} → {item.newStatus} ·{" "}
              {formatDate(item.changedAt)}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

function RefundReview({
  token,
  refreshKey,
}: {
  token: string;
  refreshKey: number;
}) {
  const [requests, setRequests] = useState<RefundRequest[]>([]);
  const [reasons, setReasons] = useState<Record<number, string>>({});
  const [isLoading, setIsLoading] = useState(true);
  const [busyRequestId, setBusyRequestId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    apiRequest<RefundRequest[]>("/support/refund-requests", { token })
      .then((result) => {
        if (active) setRequests(result);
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
  }, [refreshKey, token]);

  async function decide(requestId: number, decision: "approve" | "reject") {
    const reason = reasons[requestId]?.trim() ?? "";
    if (decision === "reject" && !reason) {
      setError("Enter a reason before rejecting a refund request.");
      return;
    }
    setBusyRequestId(requestId);
    setError("");
    setNotice("");
    try {
      await apiRequest(
        `/support/refund-requests/${requestId}/${decision}`,
        {
          method: "POST",
          token,
          ...(decision === "reject" ? { body: { reason } } : {}),
        },
      );
      setRequests((current) => current.filter((item) => item.id !== requestId));
      setNotice(
        decision === "approve"
          ? `Refund request #${requestId} approved.`
          : `Refund request #${requestId} rejected.`,
      );
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setBusyRequestId(null);
    }
  }

  return (
    <section className="staff-panel">
      <PanelHeading
        icon={RotateCcw}
        title="Refund requests"
        subtitle="Review pending requests. Approved refunds are credited to the customer wallet."
      />
      <StatusMessages error={error} notice={notice} />
      {isLoading ? (
        <LoadingMessage />
      ) : requests.length === 0 ? (
        <EmptyMessage message="There are no refund requests waiting for review." />
      ) : (
        <div className="staff-delivery-list">
          {requests.map((request) => (
            <article className="staff-panel support-refund-card" key={request.id}>
              <div className="support-refund-heading">
                <div>
                  <strong>Refund request #{request.id}</strong>
                  <p>
                    Payment #{request.paymentId} ·{" "}
                    {request.payment.billerReference ?? "No reference"}
                  </p>
                </div>
                <StatePill value={request.status} />
              </div>
              <DetailLine label="Customer" value={request.payment.wallet.account.name} />
              <DetailLine label="Email" value={request.payment.wallet.account.email} />
              <DetailLine
                label="Provider"
                value={`${request.payment.service.biller.name} · ${request.payment.service.serviceName}`}
              />
              <DetailLine label="Request reason" value={request.reason} />
              <DetailLine label="Amount" value={formatMoney(request.amount)} />
              <label className="staff-field">
                <span>Reason if rejecting</span>
                <input
                  maxLength={1000}
                  onChange={(event) =>
                    setReasons((current) => ({
                      ...current,
                      [request.id]: event.target.value,
                    }))
                  }
                  placeholder="Required to reject"
                  value={reasons[request.id] ?? ""}
                />
              </label>
              <div className="support-detail-actions">
                <button
                  className="staff-outline-button"
                  disabled={busyRequestId === request.id}
                  onClick={() => void decide(request.id, "reject")}
                  type="button"
                >
                  Reject
                </button>
                <button
                  className="button staff-primary-button"
                  disabled={busyRequestId === request.id}
                  onClick={() => void decide(request.id, "approve")}
                  type="button"
                >
                  {busyRequestId === request.id ? (
                    <LoaderCircle className="spin" size={15} />
                  ) : (
                    <Check size={15} />
                  )}
                  Approve and credit wallet
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

function ReconciliationReview({
  token,
  refreshKey,
}: {
  token: string;
  refreshKey: number;
}) {
  const [reports, setReports] = useState<ReconciliationReport[]>([]);
  const [selected, setSelected] = useState<ReconciliationReport | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    apiRequest<ReconciliationReport[]>("/reconciliation/reports", { token })
      .then((result) => {
        if (!active) return;
        setReports(result);
        setSelected((current) =>
          current ? result.find((report) => report.id === current.id) ?? null : null,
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
  }, [refreshKey, token]);

  async function openReport(reportId: number) {
    setError("");
    try {
      setSelected(
        await apiRequest<ReconciliationReport>(
          `/reconciliation/reports/${reportId}`,
          { token },
        ),
      );
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    }
  }

  return (
    <section className="staff-panel">
      <PanelHeading
        icon={GitCompareArrows}
        title="Reconciliation review"
        subtitle="Review settlement mismatches and records that need investigation."
      />
      {error && <StatusMessages error={error} />}
      {isLoading ? (
        <LoadingMessage />
      ) : reports.length === 0 ? (
        <EmptyMessage message="No settlement reports have been uploaded." />
      ) : (
        <div className="staff-support-layout support-operations-layout">
          <div className="staff-support-list">
            {reports.map((report) => (
              <button
                aria-current={selected?.id === report.id ? "true" : undefined}
                className={`staff-support-ticket ${selected?.id === report.id ? "staff-support-ticket-active" : ""}`}
                key={report.id}
                onClick={() => void openReport(report.id)}
                type="button"
              >
                <span className="staff-support-ticket-top">
                  <strong>{report.settlement.providerName}</strong>
                  <StatePill
                    value={`${report.mismatchedCount} issue${report.mismatchedCount === 1 ? "" : "s"}`}
                  />
                </span>
                <span className="staff-support-customer">
                  {report.settlement.fileName}
                </span>
                <span className="staff-support-preview">
                  Settlement {report.settlement.settlementDate} ·{" "}
                  {report.matchedCount} matched
                </span>
              </button>
            ))}
          </div>
          <section className="staff-panel support-report-detail">
            {selected ? (
              <>
                <PanelHeading
                  icon={GitCompareArrows}
                  title={`Report #${selected.id}`}
                  subtitle={`${selected.settlement.providerName} · ${selected.settlement.fileName}`}
                />
                <DetailLine label="Status" value={selected.status} />
                <DetailLine label="Matched" value={String(selected.matchedCount)} />
                <DetailLine
                  label="Mismatches"
                  value={String(selected.mismatchedCount)}
                />
                <h3 className="support-history-title">Differences</h3>
                <DifferenceList differences={selected.differences} />
              </>
            ) : (
              <EmptyMessage message="Select a report to review its discrepancies." />
            )}
          </section>
        </div>
      )}
    </section>
  );
}

function DifferenceList({ differences }: { differences: unknown }) {
  if (!Array.isArray(differences) || differences.length === 0) {
    return <EmptyMessage message="This report has no discrepancies." />;
  }
  return (
    <div className="support-difference-list">
      {differences.map((difference, index) => (
        <article className="support-difference-row" key={index}>
          {difference && typeof difference === "object" ? (
            Object.entries(difference).map(([key, value]) => (
              <DetailLine
                key={key}
                label={key.replaceAll(/([A-Z])/g, " $1")}
                value={String(value)}
              />
            ))
          ) : (
            <p>{String(difference)}</p>
          )}
        </article>
      ))}
    </div>
  );
}

function PanelHeading({
  icon: Icon,
  title,
  subtitle,
}: {
  icon: LucideIcon;
  title: string;
  subtitle: string;
}) {
  return (
    <div className="staff-panel-heading">
      <span className="staff-panel-icon tone-blue">
        <Icon size={18} />
      </span>
      <div>
        <h2>{title}</h2>
        <p>{subtitle}</p>
      </div>
    </div>
  );
}

function StatusMessages({
  error,
  notice,
}: {
  error: string;
  notice?: string;
}) {
  return (
    <>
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
    </>
  );
}

function StatePill({ value }: { value: string }) {
  const active = ["Completed", "Active", "Reconciled", "Approved"].includes(
    value,
  );
  return (
    <span
      className={`staff-state-pill ${active ? "state-active" : "state-warning"}`}
    >
      {value}
    </span>
  );
}

function DetailLine({ label, value }: { label: string; value: string }) {
  return (
    <div className="staff-summary-line">
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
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

function LoadingMessage() {
  return (
    <div className="staff-empty-state">
      <LoaderCircle className="spin" size={22} />
      <span>Loading…</span>
    </div>
  );
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
