import { useEffect, useState, type FormEvent } from "react";
import {
  ArrowDownLeft,
  ArrowRight,
  Banknote,
  CircleAlert,
  Clock3,
  LoaderCircle,
  Plus,
  ReceiptText,
  WalletCards,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import {
  apiRequest,
  getErrorMessage,
  type Account,
  type TopUpResponse,
  type Wallet,
  type WalletTransaction,
} from "../api";
import { formatMoney } from "./BillPaymentDialog";
import StaffShell, { type StaffNavItem } from "./StaffShell";

const navigation: StaffNavItem[] = [
  { id: "overview", label: "Agent desk", icon: Banknote },
  { id: "activity", label: "My activity", icon: ReceiptText },
];

interface AgentDashboardProps {
  account: Account;
  token: string;
  onSignOut: () => void;
}

export default function AgentDashboard({
  account,
  token,
  onSignOut,
}: AgentDashboardProps) {
  const [activeView, setActiveView] = useState("overview");
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    setIsLoading(true);
    setError("");

    Promise.all([
      apiRequest<Wallet>("/wallet", { token }),
      apiRequest<{ items: WalletTransaction[] }>(
        "/wallet/transactions?page=1&limit=10",
        { token },
      ),
    ])
      .then(([currentWallet, page]) => {
        if (!active) return;
        setWallet(currentWallet);
        setTransactions(page.items);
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

  async function createCashTopUp(
    customerAccountId: number,
    amount: string,
  ): Promise<TopUpResponse> {
    const response = await apiRequest<TopUpResponse>("/wallet/top-ups", {
      method: "POST",
      token,
      body: {
        amount,
        paymentMethod: "AgentCash",
        customerAccountId,
      },
    });
    setNotice(
      `${formatMoney(amount)} cash deposit was credited to customer account ${customerAccountId}.`,
    );
    setRefreshKey((current) => current + 1);
    return response;
  }

  return (
    <StaffShell
      account={account}
      activeView={activeView}
      isRefreshing={isLoading}
      navigation={navigation}
      onNavigate={setActiveView}
      onRefresh={() => setRefreshKey((current) => current + 1)}
      onSignOut={onSignOut}
      roleLabel="Agent"
    >
      <div className="staff-page-heading">
        <div>
          <p className="eyebrow">PAYLINK FIELD OPERATIONS</p>
          <h1>
            Good day, {account.name.trim().split(/\s+/)[0]}
            <span className="staff-title-spark"> ✦</span>
          </h1>
          <p>Manage customer cash deposits and review your wallet activity.</p>
        </div>
        <span className="staff-live-pill">
          <i /> Agent access active
        </span>
      </div>

      {error && <div className="staff-alert staff-alert-error">{error}</div>}
      {notice && (
        <div className="staff-alert staff-alert-success" role="status">
          {notice}
        </div>
      )}

      {activeView === "overview" ? (
        <>
          <section className="staff-hero agent-hero">
            <div className="staff-hero-copy">
              <span className="staff-hero-kicker">
                <Banknote size={15} /> AGENT CASH DESK
              </span>
              <h2>Bring PayLink closer to every customer.</h2>
              <p>
                Record cash received and credit it to an active customer wallet.
              </p>
            </div>
            <div className="staff-hero-art" aria-hidden="true">
              <img
                className="mascot-illustration mascot-float staff-hero-mascot"
                src="/mascots/savings.png"
                alt=""
              />
            </div>
          </section>

          <section className="staff-stat-grid">
            <StatCard
              icon={WalletCards}
              label="My wallet"
              value={formatMoney(wallet?.availableBalance ?? "0.00")}
              tone="purple"
            />
            <StatCard
              icon={Clock3}
              label="Held funds"
              value={formatMoney(wallet?.heldBalance ?? "0.00")}
              tone="blue"
            />
            <StatCard
              icon={ReceiptText}
              label="Recent wallet entries"
              value={String(transactions.length)}
              tone="green"
            />
          </section>

          <div className="staff-two-column">
            <CashTopUpForm isLoading={isLoading} onSubmit={createCashTopUp} />
            <AgentGuidance />
          </div>
          <RecentAgentActivity transactions={transactions.slice(0, 5)} />
        </>
      ) : (
        <RecentAgentActivity transactions={transactions} expanded />
      )}
    </StaffShell>
  );
}

function StatCard({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone: string;
}) {
  return (
    <article className="staff-stat-card">
      <span className={`staff-stat-icon tone-${tone}`}>
        <Icon size={18} />
      </span>
      <span className="staff-stat-label">{label}</span>
      <strong>{value}</strong>
    </article>
  );
}

function CashTopUpForm({
  isLoading,
  onSubmit,
}: {
  isLoading: boolean;
  onSubmit: (
    customerAccountId: number,
    amount: string,
  ) => Promise<TopUpResponse>;
}) {
  const [customerAccountId, setCustomerAccountId] = useState("");
  const [amount, setAmount] = useState("100.00");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completedTopUp, setCompletedTopUp] = useState<TopUpResponse | null>(
    null,
  );

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setCompletedTopUp(null);
    setIsSubmitting(true);
    try {
      const response = await onSubmit(Number(customerAccountId), amount);
      setCompletedTopUp(response);
      setCustomerAccountId("");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section className="staff-panel">
      <div className="staff-panel-heading">
        <span className="staff-panel-icon tone-purple">
          <ArrowDownLeft size={18} />
        </span>
        <div>
          <h2>Customer cash deposit</h2>
          <p>Credit cash received into a customer’s PayLink wallet.</p>
        </div>
      </div>

      {completedTopUp ? (
        <div className="staff-complete-card" role="status">
          <span>
            <ArrowRight size={19} />
          </span>
          <div>
            <strong>Deposit recorded</strong>
            <p>
              {formatMoney(completedTopUp.topUp.amount)} credited. Customer
              wallet balance:{" "}
              {formatMoney(completedTopUp.wallet.availableBalance)}.
            </p>
          </div>
        </div>
      ) : (
        <form className="staff-form" onSubmit={submit}>
          <label className="staff-field">
            <span>Customer account ID</span>
            <input
              min="1"
              onChange={(event) => setCustomerAccountId(event.target.value)}
              placeholder="Enter the account ID"
              required
              step="1"
              type="number"
              value={customerAccountId}
            />
          </label>
          <label className="staff-field">
            <span>Cash amount (EGP)</span>
            <div className="staff-amount-input">
              <span>EGP</span>
              <input
                min="1"
                onChange={(event) => setAmount(event.target.value)}
                required
                step="0.01"
                type="number"
                value={amount}
              />
            </div>
          </label>
          {error && (
            <p className="staff-inline-error" role="alert">
              <CircleAlert size={15} /> {error}
            </p>
          )}
          <button
            className="button staff-primary-button"
            disabled={isSubmitting || isLoading}
            type="submit"
          >
            {isSubmitting ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Plus size={17} />
            )}
            {isSubmitting ? "Recording deposit…" : "Record cash deposit"}
            {!isSubmitting && <ArrowRight size={16} />}
          </button>
          <p className="staff-form-footnote">
            This demo endpoint credits the customer wallet; it does not process
            bill payments or calculate agent commission.
          </p>
        </form>
      )}
    </section>
  );
}

function AgentGuidance() {
  return (
    <section className="staff-panel staff-guidance-panel">
      <span className="staff-panel-icon tone-blue">
        <CircleAlert size={18} />
      </span>
      <p className="eyebrow">BEFORE YOU CONFIRM</p>
      <h2>Verify the customer and amount.</h2>
      <ul>
        <li>Confirm the account ID with the customer before recording cash.</li>
        <li>Make sure the amount matches the cash received.</li>
        <li>Each deposit is recorded in the system audit log.</li>
      </ul>
      <div className="staff-guidance-decoration" aria-hidden="true">
        <WalletCards size={46} />
      </div>
    </section>
  );
}

function RecentAgentActivity({
  transactions,
  expanded = false,
}: {
  transactions: WalletTransaction[];
  expanded?: boolean;
}) {
  return (
    <section className="staff-panel staff-activity-panel">
      <div className="staff-panel-heading staff-activity-heading">
        <span className="staff-panel-icon tone-green">
          <ReceiptText size={18} />
        </span>
        <div>
          <h2>{expanded ? "My wallet activity" : "Recent wallet activity"}</h2>
          <p>Ledger entries for your agent wallet.</p>
        </div>
      </div>
      {transactions.length === 0 ? (
        <div className="staff-empty-state">
          <ReceiptText size={23} />
          <strong>No wallet activity yet</strong>
          <span>Agent actions for customer wallets are not shown here.</span>
        </div>
      ) : (
        <div className="staff-activity-list">
          {transactions.map((transaction) => (
            <div className="staff-activity-row" key={transaction.id}>
              <span className="staff-activity-symbol">
                <ArrowDownLeft size={17} />
              </span>
              <span className="staff-activity-copy">
                <strong>{transaction.type.replaceAll("_", " ")}</strong>
                <small>
                  {transaction.reference} ·{" "}
                  {new Date(transaction.date).toLocaleString()}
                </small>
              </span>
              <strong className="staff-activity-amount">
                {formatMoney(transaction.amount)}
              </strong>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
