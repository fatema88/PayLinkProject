import { useEffect, useState, type FormEvent } from "react";
import { CircleAlert, LoaderCircle, MessageCircle, Send } from "lucide-react";
import { apiRequest, getErrorMessage, type SupportTicket } from "../api";

interface AdminSupportInboxProps {
  accountId: number;
  token: string;
  refreshKey?: number;
}

export default function AdminSupportInbox({
  accountId,
  token,
  refreshKey: parentRefreshKey = 0,
}: AdminSupportInboxProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(
    null,
  );
  const [reply, setReply] = useState("");
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    const loadTickets = async (showLoading: boolean) => {
      if (showLoading) setIsLoading(true);
      try {
        const result = await apiRequest<SupportTicket[]>(
          "/admin/support/tickets",
          { token },
        );
        if (!active) return;
        setTickets(result);
        setSelectedTicketId((current) => current ?? result[0]?.id ?? null);
        setError("");
      } catch (requestError) {
        if (active) setError(getErrorMessage(requestError));
      } finally {
        if (active && showLoading) setIsLoading(false);
      }
    };

    void loadTickets(true);
    const interval = window.setInterval(() => void loadTickets(false), 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [token, refreshKey, parentRefreshKey]);

  useEffect(() => {
    if (selectedTicketId === null) {
      setSelectedTicket(null);
      return;
    }

    let active = true;
    const loadTicket = async () => {
      try {
        const result = await apiRequest<SupportTicket>(
          `/admin/support/tickets/${selectedTicketId}`,
          { token },
        );
        if (active) setSelectedTicket(result);
      } catch (requestError) {
        if (active) setError(getErrorMessage(requestError));
      }
    };

    void loadTicket();
    const interval = window.setInterval(() => void loadTicket(), 15_000);
    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [selectedTicketId, token, refreshKey, parentRefreshKey]);

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedTicketId === null) return;
    setIsSending(true);
    setError("");
    setNotice("");
    try {
      await apiRequest<unknown>(
        `/admin/support/tickets/${selectedTicketId}/messages`,
        { method: "POST", token, body: { message: reply } },
      );
      setReply("");
      setRefreshKey((current) => current + 1);
      setNotice("Your reply was sent to the customer.");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section className="staff-support">
      <header className="staff-support-heading">
        <div>
          <p className="eyebrow">CUSTOMER CARE</p>
          <h2>Support inbox</h2>
          <p>Customer conversations refresh automatically every 15 seconds.</p>
        </div>
        <span className="staff-live-pill">
          <i /> {tickets.length} recent requests
        </span>
      </header>

      {error && (
        <div className="staff-alert staff-alert-error" role="alert">
          <CircleAlert size={17} /> {error}
        </div>
      )}
      {notice && (
        <div className="staff-alert staff-alert-success" role="status">
          <MessageCircle size={17} /> {notice}
        </div>
      )}

      <div className="staff-support-layout">
        <section className="staff-panel staff-support-list-panel">
          <div className="staff-panel-heading">
            <span className="staff-panel-icon tone-violet">
              <MessageCircle size={18} />
            </span>
            <div>
              <h2>Recent requests</h2>
              <p>Newest conversations appear first.</p>
            </div>
          </div>
          {isLoading ? (
            <div className="staff-empty-state">
              <LoaderCircle className="spin" size={20} />
              Loading requests…
            </div>
          ) : tickets.length === 0 ? (
            <div className="staff-empty-state">
              No customer support requests yet.
            </div>
          ) : (
            <div className="staff-support-list">
              {tickets.map((ticket) => (
                <button
                  aria-current={
                    selectedTicketId === ticket.id ? "true" : undefined
                  }
                  className={`staff-support-ticket ${selectedTicketId === ticket.id ? "staff-support-ticket-active" : ""}`}
                  key={ticket.id}
                  onClick={() => setSelectedTicketId(ticket.id)}
                  type="button"
                >
                  <span className="staff-support-ticket-top">
                    <strong>{ticket.subject}</strong>
                    <span
                      className={`staff-support-status status-${ticket.status.toLowerCase()}`}
                    >
                      {ticket.status}
                    </span>
                  </span>
                  <span className="staff-support-customer">
                    {ticket.customer?.name} · {ticket.customer?.email}
                  </span>
                  <span className="staff-support-preview">
                    {ticket.messages[0]?.message ?? "No messages"}
                  </span>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="staff-panel staff-support-thread-panel">
          {selectedTicket ? (
            <>
              <div className="staff-support-thread-heading">
                <div>
                  <p className="eyebrow">
                    REQUEST #{selectedTicket.id} ·{" "}
                    {selectedTicket.customer?.email}
                  </p>
                  <h2>{selectedTicket.subject}</h2>
                </div>
                <span
                  className={`staff-support-status status-${selectedTicket.status.toLowerCase()}`}
                >
                  {selectedTicket.status}
                </span>
              </div>
              <div className="staff-support-messages">
                {selectedTicket.messages.map((message) => (
                  <article
                    className={`staff-support-message ${message.sender.id === accountId ? "staff-support-message-own" : ""}`}
                    key={message.id}
                  >
                    <div className="staff-support-message-meta">
                      <strong>
                        {message.sender.id === accountId
                          ? "You"
                          : message.sender.name}
                      </strong>
                      <time>{formatDate(message.createdAt)}</time>
                    </div>
                    <p>{message.message}</p>
                  </article>
                ))}
              </div>
              <form className="staff-support-reply" onSubmit={sendReply}>
                <label className="staff-field">
                  <span>Reply to customer</span>
                  <textarea
                    maxLength={5000}
                    onChange={(event) => setReply(event.target.value)}
                    placeholder="Write a helpful response…"
                    required
                    rows={3}
                    value={reply}
                  />
                </label>
                <button
                  className="button button-primary"
                  disabled={isSending}
                  type="submit"
                >
                  {isSending ? (
                    <LoaderCircle className="spin" size={17} />
                  ) : (
                    <Send size={16} />
                  )}
                  Send reply
                </button>
              </form>
            </>
          ) : (
            <div className="staff-support-thread-empty">
              <span className="staff-panel-icon tone-violet">
                <MessageCircle size={21} />
              </span>
              <h2>Select a customer request</h2>
              <p>Choose a conversation to read it and send a reply.</p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}

function formatDate(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}
