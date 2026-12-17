import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  Bell,
  Check,
  ChevronRight,
  CircleHelp,
  CreditCard,
  Droplets,
  House,
  LogOut,
  Menu,
  MessageCircle,
  Plus,
  ReceiptText,
  Search,
  Settings,
  Smartphone,
  WalletCards,
  X,
  Zap,
} from "lucide-react";
import type { ReactNode } from "react";
import {
  ApiError,
  apiRequest,
  getErrorMessage,
  type Account,
  type Biller,
  type BillerService,
  type LoginResponse,
  type Notification,
  type Payment,
  type Wallet as WalletSnapshot,
  type WalletTransaction,
} from "./api";
import AuthScreen from "./components/AuthScreen";
import AdminDashboard from "./components/AdminDashboard";
import AgentDashboard from "./components/AgentDashboard";
import BillPaymentDialog, { formatMoney } from "./components/BillPaymentDialog";
import TopUpDialog from "./components/TopUpDialog";
import SupportCenter from "./components/SupportCenter";

type Tab = "overview" | "bills" | "activity" | "notifications" | "support";

const navigation: { id: Tab; label: string; icon: typeof House }[] = [
  { id: "overview", label: "Overview", icon: House },
  { id: "bills", label: "Pay bills", icon: ReceiptText },
  { id: "activity", label: "Activity", icon: ArrowLeftRight },
  { id: "notifications", label: "Notifications", icon: Bell },
  { id: "support", label: "Support", icon: MessageCircle },
];

export default function App() {
  const [token, setToken] = useState(() =>
    window.sessionStorage.getItem("paylink.access-token"),
  );
  const [account, setAccount] = useState<Account | null>(null);
  const [wallet, setWallet] = useState<WalletSnapshot | null>(null);
  const [billers, setBillers] = useState<Biller[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [transactions, setTransactions] = useState<WalletTransaction[]>([]);
  const [notifications, setNotifications] = useState<Notification[]>([]);
  const [activeTab, setActiveTab] = useState<Tab>("overview");
  const [selectedService, setSelectedService] = useState<{
    biller: string;
    service: BillerService;
  } | null>(null);
  const [isTopUpOpen, setIsTopUpOpen] = useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = useState(false);
  const [isLoading, setIsLoading] = useState(Boolean(token));
  const [loadError, setLoadError] = useState("");
  const [toast, setToast] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }
    const accessToken = token;

    let active = true;
    setIsLoading(true);
    setLoadError("");

    async function loadWorkspace() {
      try {
        const me = await apiRequest<Account>("/auth/me", {
          token: accessToken,
        });
        if (!active) return;
        setAccount(me);

        if (me.accountType === "Customer") {
          const [
            currentWallet,
            activeBillers,
            paymentPage,
            transactionPage,
            userNotifications,
          ] = await Promise.all([
            apiRequest<WalletSnapshot>("/wallet", { token: accessToken }),
            apiRequest<Biller[]>("/billers", { token: accessToken }),
            apiRequest<{ items: Payment[] }>("/payments?page=1&limit=8", {
              token: accessToken,
            }),
            apiRequest<{ items: WalletTransaction[] }>(
              "/wallet/transactions?page=1&limit=8",
              { token: accessToken },
            ),
            apiRequest<Notification[]>("/notifications", {
              token: accessToken,
            }),
          ]);
          if (!active) return;
          setWallet(currentWallet);
          setBillers(activeBillers);
          setPayments(paymentPage.items);
          setTransactions(
            transactionPage.items.filter(
              (transaction) => transaction.balanceType !== "Held",
            ),
          );
          setNotifications(userNotifications);
        } else if (me.accountType === "Agent") {
          const [currentWallet, transactionPage] = await Promise.all([
            apiRequest<WalletSnapshot>("/wallet", { token: accessToken }),
            apiRequest<{ items: WalletTransaction[] }>(
              "/wallet/transactions?page=1&limit=8",
              { token: accessToken },
            ),
          ]);
          if (!active) return;
          setWallet(currentWallet);
          setTransactions(transactionPage.items);
        }
      } catch (error) {
        if (!active) return;
        if (error instanceof ApiError && error.status === 401) {
          window.sessionStorage.removeItem("paylink.access-token");
          setToken(null);
          setAccount(null);
          return;
        }
        setLoadError(getErrorMessage(error));
      } finally {
        if (active) setIsLoading(false);
      }
    }

    void loadWorkspace();

    return () => {
      active = false;
    };
  }, [token, refreshKey]);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(""), 3600);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const unreadCount = useMemo(
    () => notifications.filter((notification) => !notification.isRead).length,
    [notifications],
  );

  function onAuthenticated(session: LoginResponse) {
    window.sessionStorage.setItem("paylink.access-token", session.accessToken);
    setAccount(session.account);
    setToken(session.accessToken);
    setActiveTab("overview");
  }

  function signOut() {
    window.sessionStorage.removeItem("paylink.access-token");
    setToken(null);
    setAccount(null);
    setWallet(null);
    setBillers([]);
    setPayments([]);
    setTransactions([]);
    setNotifications([]);
  }

  function refreshData() {
    setRefreshKey((current) => current + 1);
  }

  function addToast(message: string) {
    setToast(message);
  }

  async function markAsRead(notification: Notification) {
    if (!token || notification.isRead) return;
    try {
      await apiRequest(`/notifications/${notification.id}/read`, {
        method: "PATCH",
        token,
      });
      setNotifications((current) =>
        current.map((item) =>
          item.id === notification.id ? { ...item, isRead: true } : item,
        ),
      );
    } catch (error) {
      addToast(getErrorMessage(error));
    }
  }

  if (!token) {
    return <AuthScreen onAuthenticated={onAuthenticated} />;
  }

  if (isLoading && !account) {
    return (
      <main className="loading-screen">
        <span className="brand-mark">
          <WalletCards size={21} />
        </span>
        <span className="loading-indicator" />
        <p>Getting your wallet ready…</p>
      </main>
    );
  }

  if (!account) {
    return (
      <main className="loading-screen load-error-screen">
        <span className="modal-symbol">
          <CircleHelp size={21} />
        </span>
        <h1>We couldn’t load your PayLink account</h1>
        <p>{loadError || "Please check your connection and try again."}</p>
        <div className="loading-actions">
          <button
            className="button button-primary"
            onClick={refreshData}
            type="button"
          >
            Try again
          </button>
          <button
            className="button button-quiet"
            onClick={signOut}
            type="button"
          >
            Sign out
          </button>
        </div>
      </main>
    );
  }

  if (account.accountType === "Admin") {
    return (
      <AdminDashboard account={account} onSignOut={signOut} token={token} />
    );
  }

  if (account.accountType === "Agent") {
    return (
      <AgentDashboard account={account} onSignOut={signOut} token={token} />
    );
  }

  if (account.accountType === "Support") {
    return (
      <main className="loading-screen load-error-screen">
        <span className="modal-symbol">
          <CircleHelp size={21} />
        </span>
        <h1>Support workspace</h1>
        <p>
          This web app currently provides customer, agent, and admin workspaces.
          Sign out to use another account.
        </p>
        <button className="button button-quiet" onClick={signOut} type="button">
          Sign out
        </button>
      </main>
    );
  }

  const firstName = account.name.trim().split(/\s+/)[0] || "there";
  const fullName = (serviceId: number) =>
    billers
      .flatMap((biller) =>
        biller.services.map((service) => ({
          serviceId: service.id,
          biller: biller.name,
          serviceName: service.serviceName,
        })),
      )
      .find((item) => item.serviceId === serviceId);

  function openBill(billerName: string, service: BillerService) {
    setSelectedService({ biller: billerName, service });
    setIsMobileMenuOpen(false);
  }

  function handlePayment(payment: Payment) {
    refreshData();
    addToast(
      payment.status === "Completed"
        ? "Bill paid successfully."
        : `Payment status: ${payment.status}.`,
    );
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${isMobileMenuOpen ? "sidebar-open" : ""}`}>
        <a className="brand" href="/" aria-label="PayLink home">
          <span className="brand-mark">
            <WalletCards size={21} />
          </span>
          <span>paylink</span>
        </a>
        <div className="sidebar-caption">YOUR SPACE</div>
        <nav className="side-nav" aria-label="Main navigation">
          {navigation.map((item) => {
            const Icon = item.icon;
            return (
              <button
                aria-current={activeTab === item.id ? "page" : undefined}
                className={`nav-item ${activeTab === item.id ? "nav-item-active" : ""}`}
                key={item.id}
                onClick={() => {
                  setActiveTab(item.id);
                  setIsMobileMenuOpen(false);
                }}
                type="button"
              >
                <Icon size={19} strokeWidth={1.8} />
                <span>{item.label}</span>
                {item.id === "notifications" && unreadCount > 0 && (
                  <span className="nav-count">{unreadCount}</span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className="support-card">
            <span className="support-icon">
              <CircleHelp size={18} />
            </span>
            <strong>Need a hand?</strong>
            <p>We’re here to help you stay on top of things.</p>
            <button
              type="button"
              onClick={() => {
                setActiveTab("support");
                setIsMobileMenuOpen(false);
              }}
            >
              Get support <ArrowRight size={14} />
            </button>
          </div>
          <button
            className="nav-item signout-button"
            onClick={signOut}
            type="button"
          >
            <LogOut size={18} />
            <span>Sign out</span>
          </button>
          <div className="sidebar-user">
            <span className="avatar">{initials(account.name)}</span>
            <span className="sidebar-user-copy">
              <strong>{account.name}</strong>
              <small>{account.accountType}</small>
            </span>
            <button
              aria-label="Sign out"
              className="user-more"
              onClick={signOut}
              title="Sign out"
              type="button"
            >
              <Settings size={17} />
            </button>
          </div>
        </div>
      </aside>

      {isMobileMenuOpen && (
        <button
          aria-label="Close navigation"
          className="mobile-nav-scrim"
          onClick={() => setIsMobileMenuOpen(false)}
          type="button"
        />
      )}

      <main className="main-panel">
        <header className="topbar">
          <button
            aria-label="Open menu"
            className="icon-button mobile-menu-button"
            onClick={() => setIsMobileMenuOpen(true)}
            type="button"
          >
            <Menu size={21} />
          </button>
          <div className="breadcrumb">
            <span>PayLink</span>
            <ChevronRight size={15} />
            <strong>
              {navigation.find((item) => item.id === activeTab)?.label}
            </strong>
          </div>
          <div className="topbar-actions">
            <button
              aria-label="Search services"
              className="icon-button topbar-search"
              onClick={() => setActiveTab("bills")}
              type="button"
            >
              <Search size={19} />
            </button>
            <button
              aria-label={`Notifications${unreadCount ? `, ${unreadCount} unread` : ""}`}
              className="icon-button notification-button"
              onClick={() => setActiveTab("notifications")}
              type="button"
            >
              <Bell size={19} />
              {unreadCount > 0 && <span className="notification-dot" />}
            </button>
            <button
              className="topbar-user"
              onClick={signOut}
              title="Sign out"
              type="button"
            >
              <span className="avatar">{initials(account.name)}</span>
              <span className="topbar-user-name">{firstName}</span>
            </button>
          </div>
        </header>

        {loadError && (
          <div className="inline-error" role="alert">
            <span>{loadError}</span>
            <button
              aria-label="Dismiss error"
              onClick={() => setLoadError("")}
              type="button"
            >
              <X size={16} />
            </button>
          </div>
        )}

        <div className="page-content">
          {activeTab === "overview" && (
            <Overview
              account={account}
              billers={billers}
              fullName={fullName}
              notifications={notifications}
              onAddMoney={() => setIsTopUpOpen(true)}
              onNavigate={setActiveTab}
              onOpenBill={openBill}
              payments={payments}
              transactions={transactions}
              wallet={wallet}
            />
          )}
          {activeTab === "bills" && (
            <BillsPage billers={billers} onOpenBill={openBill} />
          )}
          {activeTab === "activity" && (
            <ActivityPage
              billers={billers}
              onAddMoney={() => setIsTopUpOpen(true)}
              payments={payments}
              transactions={transactions}
            />
          )}
          {activeTab === "notifications" && (
            <NotificationsPage
              notifications={notifications}
              onMarkAsRead={markAsRead}
            />
          )}
          {activeTab === "support" && token && account && (
            <SupportCenter accountId={account.id} token={token} />
          )}
        </div>

        <footer className="app-footer">
          <span>© {new Date().getFullYear()} PayLink</span>
          <span>Wallet and bill payments, made simple.</span>
        </footer>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Mobile navigation">
        {navigation.map((item) => {
          const Icon = item.icon;
          return (
            <button
              aria-current={activeTab === item.id ? "page" : undefined}
              className={activeTab === item.id ? "mobile-nav-active" : ""}
              key={item.id}
              onClick={() => setActiveTab(item.id)}
              type="button"
            >
              <span className="mobile-nav-icon">
                <Icon size={19} />
              </span>
              <span>
                {item.label === "Notifications" ? "Alerts" : item.label}
              </span>
              {item.id === "notifications" && unreadCount > 0 && <i />}
            </button>
          );
        })}
      </nav>

      {selectedService && token && (
        <BillPaymentDialog
          billerName={selectedService.biller}
          onAddFunds={() => setIsTopUpOpen(true)}
          onClose={() => setSelectedService(null)}
          onPaid={handlePayment}
          service={selectedService.service}
          token={token}
          wallet={wallet}
        />
      )}
      {isTopUpOpen && token && (
        <TopUpDialog
          onClose={() => setIsTopUpOpen(false)}
          onCompleted={(response) => {
            setWallet(response.wallet);
            refreshData();
            addToast("Money added to your wallet.");
          }}
          token={token}
        />
      )}
      {toast && (
        <div className="toast-message" role="status">
          <span className="toast-check">
            <Check size={15} />
          </span>
          {toast}
          <button
            aria-label="Dismiss notification"
            onClick={() => setToast("")}
            type="button"
          >
            <X size={15} />
          </button>
        </div>
      )}
    </div>
  );
}

interface OverviewProps {
  account: Account;
  wallet: WalletSnapshot | null;
  billers: Biller[];
  payments: Payment[];
  transactions: WalletTransaction[];
  notifications: Notification[];
  fullName: (
    serviceId: number,
  ) => { serviceId: number; biller: string; serviceName: string } | undefined;
  onAddMoney: () => void;
  onNavigate: (tab: Tab) => void;
  onOpenBill: (billerName: string, service: BillerService) => void;
}

function Overview({
  account,
  wallet,
  billers,
  payments,
  transactions,
  notifications,
  fullName,
  onAddMoney,
  onNavigate,
  onOpenBill,
}: OverviewProps) {
  const hour = new Date().getHours();
  const greeting =
    hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";
  const recentServices = billers
    .flatMap((biller) =>
      biller.services.map((service) => ({ biller: biller.name, service })),
    )
    .slice(0, 4);
  const paidCount = payments.filter(
    (payment) => payment.status === "Completed",
  ).length;
  const unreadCount = notifications.filter((item) => !item.isRead).length;

  return (
    <>
      <section className="welcome-row">
        <div>
          <p className="eyebrow">YOUR FINANCIAL HOME</p>
          <h1>
            {greeting}, {account.name.trim().split(/\s+/)[0]}{" "}
            <span className="wave">✦</span>
          </h1>
          <p className="welcome-subtitle">
            A little more ease in every money moment.
          </p>
        </div>
        <button
          className="button button-soft welcome-add-button"
          onClick={onAddMoney}
          type="button"
        >
          <Plus size={17} /> Add money
        </button>
      </section>

      <section className="overview-grid">
        <div className="balance-card">
          <div className="balance-card-glow" />
          <div className="balance-card-content">
            <div className="balance-card-heading">
              <span className="balance-card-brand">
                <WalletCards size={17} /> PayLink wallet
              </span>
              <span className="balance-status">
                <span /> ACTIVE
              </span>
            </div>
            <div className="balance-label">AVAILABLE BALANCE</div>
            <div className="balance-amount">
              {formatMoney(wallet?.availableBalance ?? "0.00")}
            </div>
            <div className="balance-card-bottom">
              <span>
                <small>HELD</small> {formatMoney(wallet?.heldBalance ?? "0.00")}
              </span>
              <span className="balance-card-dots">
                <i />
                <i />
              </span>
            </div>
          </div>
          <div className="balance-card-art" aria-hidden="true">
            <span className="art-ring art-ring-one" />
            <span className="art-ring art-ring-two" />
            <img
              className="mascot-illustration mascot-float balance-mascot"
              src="/mascots/wallet-payments.png"
              alt=""
            />
            <span className="art-star">✦</span>
          </div>
        </div>

        <div className="insight-card">
          <div className="insight-head">
            <span className="insight-icon">
              <Zap size={17} />
            </span>
            <span className="eyebrow">YOUR PAYLINK PULSE</span>
          </div>
          <div className="insight-metrics">
            <div>
              <strong>{paidCount}</strong>
              <span>Bills paid</span>
            </div>
            <div>
              <strong>{unreadCount}</strong>
              <span>New alerts</span>
            </div>
          </div>
          <div className="insight-progress">
            <span>
              <i />
            </span>
            <small>
              {unreadCount
                ? `You have ${unreadCount} new updates to catch up on.`
                : "You're all caught up with your money."}
            </small>
          </div>
        </div>
      </section>

      <section className="quick-actions">
        <button
          className="quick-action"
          onClick={() => onNavigate("bills")}
          type="button"
        >
          <span className="quick-action-icon quick-lilac">
            <ReceiptText size={19} />
          </span>
          <span>
            <strong>Pay a bill</strong>
            <small>Utilities, mobile & more</small>
          </span>
          <ChevronRight className="quick-arrow" size={17} />
        </button>
        <button className="quick-action" onClick={onAddMoney} type="button">
          <span className="quick-action-icon quick-mint">
            <Plus size={20} />
          </span>
          <span>
            <strong>Add money</strong>
            <small>Top up your wallet</small>
          </span>
          <ChevronRight className="quick-arrow" size={17} />
        </button>
        <button
          className="quick-action"
          onClick={() => onNavigate("activity")}
          type="button"
        >
          <span className="quick-action-icon quick-peach">
            <ArrowLeftRight size={18} />
          </span>
          <span>
            <strong>View activity</strong>
            <small>See your latest moves</small>
          </span>
          <ChevronRight className="quick-arrow" size={17} />
        </button>
      </section>

      <div className="section-heading">
        <div>
          <p className="eyebrow">SIMPLE, EVERYDAY PAYMENTS</p>
          <h2>Pay a bill</h2>
        </div>
        <button
          className="text-button"
          onClick={() => onNavigate("bills")}
          type="button"
        >
          All services <ArrowRight size={15} />
        </button>
      </div>
      {recentServices.length ? (
        <div className="service-grid service-grid-overview">
          {recentServices.map(({ biller, service }, index) => (
            <ServiceCard
              billerName={biller}
              key={service.id}
              onClick={() => onOpenBill(biller, service)}
              service={service}
              variant={index}
            />
          ))}
        </div>
      ) : (
        <EmptyState
          title="No billers available"
          message="The biller catalog is empty right now. Try again later."
          icon={<ReceiptText size={20} />}
        />
      )}

      <div className="section-heading section-heading-activity">
        <div>
          <p className="eyebrow">YOUR LATEST MOVES</p>
          <h2>Recent activity</h2>
        </div>
        <button
          className="text-button"
          onClick={() => onNavigate("activity")}
          type="button"
        >
          See all <ArrowRight size={15} />
        </button>
      </div>
      <RecentActivity
        billers={billers}
        fullName={fullName}
        onSeeAll={() => onNavigate("activity")}
        payments={payments}
        transactions={transactions.slice(0, 4)}
      />
    </>
  );
}

function BillsPage({
  billers,
  onOpenBill,
}: {
  billers: Biller[];
  onOpenBill: (billerName: string, service: BillerService) => void;
}) {
  const serviceCount = billers.reduce(
    (count, biller) => count + biller.services.length,
    0,
  );

  return (
    <>
      <section className="page-intro page-intro-mascot">
        <div>
          <p className="eyebrow">PAY THE EVERYDAY</p>
          <h1>All your bills, one place.</h1>
          <p>Choose a provider and we’ll securely fetch the amount due.</p>
        </div>
        <img
          className="mascot-illustration mascot-float bills-mascot"
          src="/mascots/billing-receipt.png"
          alt=""
          aria-hidden="true"
        />
      </section>
      <div className="catalog-toolbar">
        <span>
          <strong>{serviceCount}</strong> services across{" "}
          <strong>{billers.length}</strong> providers
        </span>
        <span className="catalog-live">
          <span className="online-dot" /> Live catalog
        </span>
      </div>
      {billers.length ? (
        billers.map((biller) => (
          <section className="biller-section" key={biller.id}>
            <div className="biller-section-heading">
              <span className={`provider-icon ${providerClass(biller.name)}`}>
                {providerIcon(biller.name, 20)}
              </span>
              <div>
                <h2>{biller.name}</h2>
                <p>
                  {biller.services.length} available service
                  {biller.services.length === 1 ? "" : "s"}
                </p>
              </div>
            </div>
            <div className="service-grid">
              {biller.services.map((service, index) => (
                <ServiceCard
                  billerName={biller.name}
                  key={service.id}
                  onClick={() => onOpenBill(biller.name, service)}
                  service={service}
                  variant={index}
                />
              ))}
            </div>
          </section>
        ))
      ) : (
        <EmptyState
          title="We’re refreshing the catalog"
          message="No bill payment services are available right now."
          icon={<ReceiptText size={20} />}
        />
      )}
    </>
  );
}

function ActivityPage({
  billers,
  payments,
  transactions,
  onAddMoney,
}: {
  billers: Biller[];
  payments: Payment[];
  transactions: WalletTransaction[];
  onAddMoney: () => void;
}) {
  return (
    <>
      <section className="page-intro activity-intro">
        <div>
          <p className="eyebrow">YOUR MONEY, IN MOTION</p>
          <h1>Activity</h1>
          <p>Every payment and wallet move, all in one place.</p>
        </div>
        <button
          className="button button-soft"
          onClick={onAddMoney}
          type="button"
        >
          <Plus size={17} /> Add money
        </button>
      </section>
      <section className="content-card">
        <div className="content-card-heading">
          <div>
            <h2>Wallet ledger</h2>
            <p>Latest transactions recorded in your wallet.</p>
          </div>
          <span className="record-count">{transactions.length} records</span>
        </div>
        {transactions.length ? (
          <div className="activity-list">
            {transactions.map((transaction) => {
              const payment = findPayment(payments, transaction.reference);
              const service =
                payment &&
                billers
                  .flatMap((biller) =>
                    biller.services.map((item) => ({ biller, service: item })),
                  )
                  .find((item) => item.service.id === payment.serviceId);
              return (
                <ActivityRow
                  key={transaction.id}
                  amount={transaction.amount}
                  date={transaction.date}
                  icon={getTransactionIcon(transaction.type)}
                  isPositive={Number(transaction.amount) > 0}
                  subtitle={
                    service?.biller.name ??
                    transaction.reference ??
                    transaction.balanceType
                  }
                  title={
                    service?.service.serviceName ??
                    getTransactionTitle(transaction.type) ??
                    "Wallet transaction"
                  }
                />
              );
            })}
          </div>
        ) : (
          <EmptyState
            title="Your activity will show up here"
            message="Add money or pay your first bill to get started."
            icon={<ArrowLeftRight size={20} />}
            image="/mascots/savings.png"
          />
        )}
      </section>
      <section className="content-card payments-card">
        <div className="content-card-heading">
          <div>
            <h2>Bill payments</h2>
            <p>Recent bill payment statuses.</p>
          </div>
        </div>
        {payments.length ? (
          <div className="payment-history">
            {payments.map((payment) => {
              const service = billers
                .flatMap((biller) =>
                  biller.services.map((item) => ({ biller, service: item })),
                )
                .find((item) => item.service.id === payment.serviceId);
              return (
                <div className="payment-history-row" key={payment.id}>
                  <span
                    className={`provider-icon small-provider ${providerClass(service?.biller.name ?? "")}`}
                  >
                    {providerIcon(service?.biller.name ?? "", 17)}
                  </span>
                  <span className="payment-history-title">
                    <strong>
                      {service?.service.serviceName ?? "Bill payment"}
                    </strong>
                    <small>
                      {formatDate(payment.createdAt)} ·{" "}
                      {service?.biller.name ?? "Provider"}
                    </small>
                  </span>
                  <span
                    className={`status-pill status-${payment.status.toLowerCase()}`}
                  >
                    {payment.status}
                  </span>
                  <strong className="payment-history-amount">
                    {formatMoney(payment.totalAmount)}
                  </strong>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="muted-empty">No bill payments yet.</p>
        )}
      </section>
    </>
  );
}

function NotificationsPage({
  notifications,
  onMarkAsRead,
}: {
  notifications: Notification[];
  onMarkAsRead: (notification: Notification) => void;
}) {
  return (
    <>
      <section className="page-intro">
        <p className="eyebrow">STAY IN THE LOOP</p>
        <h1>Your notifications</h1>
        <p>Payment updates and important wallet activity.</p>
      </section>
      <section className="content-card notification-card">
        {notifications.length ? (
          <div className="notification-list">
            {notifications.map((notification) => (
              <article
                className={`notification-row ${notification.isRead ? "" : "notification-unread"}`}
                key={notification.id}
              >
                <span className="notification-icon">
                  <Bell size={18} />
                </span>
                <div className="notification-copy">
                  <p>{notification.message}</p>
                  <span>
                    {formatDate(notification.createdAt)} ·{" "}
                    {notification.channel} · {notification.deliveryStatus}
                  </span>
                </div>
                {!notification.isRead ? (
                  <button
                    className="mark-read-button"
                    onClick={() => onMarkAsRead(notification)}
                    type="button"
                  >
                    Mark read
                  </button>
                ) : (
                  <span className="read-label">
                    <Check size={14} /> Read
                  </span>
                )}
              </article>
            ))}
          </div>
        ) : (
          <EmptyState
            title="It’s quiet here"
            message="We’ll let you know when there’s something new."
            icon={<Bell size={20} />}
          />
        )}
      </section>
    </>
  );
}

function ServiceCard({
  billerName,
  service,
  variant,
  onClick,
}: {
  billerName: string;
  service: BillerService;
  variant: number;
  onClick: () => void;
}) {
  return (
    <button className="service-card" onClick={onClick} type="button">
      <span
        className={`service-icon service-icon-${variant % 4} ${providerClass(billerName)}`}
      >
        {providerIcon(billerName, 19)}
      </span>
      <span className="service-card-copy">
        <strong>{service.serviceName}</strong>
        <small>
          {billerName} · from {formatMoney(service.minAmount)}
        </small>
      </span>
      <span className="service-arrow">
        <ArrowUpRight size={16} />
      </span>
    </button>
  );
}

function RecentActivity({
  billers,
  fullName,
  payments,
  transactions,
  onSeeAll,
}: {
  billers: Biller[];
  fullName: OverviewProps["fullName"];
  payments: Payment[];
  transactions: WalletTransaction[];
  onSeeAll: () => void;
}) {
  if (!transactions.length) {
    return (
      <div className="content-card activity-empty-card">
        <EmptyState
          title="Nothing here just yet"
          message="Your wallet activity will appear here after your first transaction."
          icon={<ArrowDownLeft size={20} />}
          image="/mascots/savings.png"
          action={
            <button className="text-button" onClick={onSeeAll} type="button">
              Explore activity <ArrowRight size={15} />
            </button>
          }
        />
      </div>
    );
  }

  return (
    <section className="content-card recent-activity-card">
      <div className="activity-list">
        {transactions.map((transaction) => {
          const payment = findPayment(payments, transaction.reference);
          const service = payment ? fullName(payment.serviceId) : undefined;
          return (
            <ActivityRow
              key={transaction.id}
              amount={transaction.amount}
              date={transaction.date}
              icon={getTransactionIcon(transaction.type)}
              isPositive={Number(transaction.amount) > 0}
              subtitle={
                service?.biller ??
                transaction.reference ??
                transaction.balanceType
              }
              title={
                getTransactionTitle(transaction.type) ??
                service?.serviceName ??
                "Wallet transaction"
              }
              provider={service?.biller ?? billers[0]?.name}
            />
          );
        })}
      </div>
    </section>
  );
}

function ActivityRow({
  amount,
  date,
  icon,
  isPositive,
  subtitle,
  title,
  provider,
}: {
  amount: string;
  date: string;
  icon: ReactNode;
  isPositive: boolean;
  subtitle: string;
  title: string;
  provider?: string;
}) {
  return (
    <div className="activity-row">
      <span
        className={`activity-icon ${isPositive ? "activity-in" : "activity-out"}`}
      >
        {provider ? providerIcon(provider, 18) : icon}
      </span>
      <span className="activity-copy">
        <strong>{title}</strong>
        <small>
          {subtitle} · {formatDate(date)}
        </small>
      </span>
      <strong
        className={`activity-amount ${isPositive ? "amount-positive" : ""}`}
      >
        {isPositive ? "+" : ""}
        {formatMoney(amount)}
      </strong>
    </div>
  );
}

function EmptyState({
  icon,
  title,
  message,
  image,
  action,
}: {
  icon: ReactNode;
  title: string;
  message: string;
  image?: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      {image ? (
        <img
          className="mascot-illustration mascot-float empty-state-mascot"
          src={image}
          alt=""
          aria-hidden="true"
        />
      ) : (
        <span className="empty-state-icon">{icon}</span>
      )}
      <strong>{title}</strong>
      <p>{message}</p>
      {action}
    </div>
  );
}

function findPayment(payments: Payment[], reference: string | null) {
  if (!reference) return undefined;
  return payments.find(
    (payment) =>
      payment.billerReference === reference ||
      reference === `PAY-${payment.id}`,
  );
}

function providerIcon(name: string, size: number) {
  const normalized = name.toLowerCase();
  if (normalized.includes("aqua") || normalized.includes("water"))
    return <Droplets size={size} />;
  if (normalized.includes("topup") || normalized.includes("mobile"))
    return <Smartphone size={size} />;
  if (normalized.includes("electro") || normalized.includes("electric"))
    return <Zap size={size} />;
  return <CreditCard size={size} />;
}

function providerClass(name: string) {
  const normalized = name.toLowerCase();
  if (normalized.includes("aqua") || normalized.includes("water"))
    return "provider-aqua";
  if (normalized.includes("topup") || normalized.includes("mobile"))
    return "provider-mobile";
  if (normalized.includes("electro") || normalized.includes("electric"))
    return "provider-electric";
  return "provider-default";
}

function getTransactionTitle(type: string): string | null {
  const labels: Record<string, string> = {
    TopUpCredit: "Wallet top-up",
    PaymentFundsHold: "Bill payment",
    PaymentFundsRelease: "Payment returned",
    PaymentDebit: "Bill payment",
  };
  return labels[type] ?? null;
}

function getTransactionIcon(type: string) {
  if (type.toLowerCase().includes("topup")) return <Plus size={18} />;
  if (type.toLowerCase().includes("release"))
    return <ArrowDownLeft size={18} />;
  return <ArrowUpRight size={18} />;
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat("en-EG", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
