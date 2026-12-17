import { useEffect, useState, type FormEvent } from "react";
import {
  CircleHelp,
  Clock3,
  LoaderCircle,
  MessageCircle,
  Send,
} from "lucide-react";
import { apiRequest, getErrorMessage, type SupportTicket } from "../api";

interface SupportCenterProps {
  accountId: number;
  token: string;
}

export default function SupportCenter({
  accountId,
  token,
}: SupportCenterProps) {
  const [tickets, setTickets] = useState<SupportTicket[]>([]);
  const [selectedTicketId, setSelectedTicketId] = useState<number | null>(null);
  const [selectedTicket, setSelectedTicket] = useState<SupportTicket | null>(
    null,
  );
  const [subject, setSubject] = useState("");
  const [newMessage, setNewMessage] = useState("");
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
        const result = await apiRequest<SupportTicket[]>("/support/tickets", {
          token,
        });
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
  }, [token, refreshKey]);

  useEffect(() => {
    if (selectedTicketId === null) {
      setSelectedTicket(null);
      return;
    }

    let active = true;
    const loadTicket = async () => {
      try {
        const result = await apiRequest<SupportTicket>(
          `/support/tickets/${selectedTicketId}`,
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
  }, [selectedTicketId, token, refreshKey]);

  async function createTicket(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setIsSending(true);
    setError("");
    setNotice("");
    try {
      const ticket = await apiRequest<SupportTicket>("/support/tickets", {
        method: "POST",
        token,
        body: { subject, message: newMessage },
      });
      setSubject("");
      setNewMessage("");
      setSelectedTicketId(ticket.id);
      setSelectedTicket(ticket);
      setRefreshKey((current) => current + 1);
      setNotice("Your message was sent to PayLink support.");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSending(false);
    }
  }

  async function sendReply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (selectedTicketId === null) return;
    setIsSending(true);
    setError("");
    setNotice("");
    try {
      await apiRequest<unknown>(
        `/support/tickets/${selectedTicketId}/messages`,
        { method: "POST", token, body: { message: reply } },
      );
      setReply("");
      setRefreshKey((current) => current + 1);
      setNotice("Your reply was sent.");
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSending(false);
    }
  }

  return (
    <section className="support-workspace">
      <header className="support-page-heading">
        <div>
          <p className="eyebrow">PAYLINK CUSTOMER CARE</p>
          <h1>How can we help?</h1>
          <p>Send a message to our team and continue the conversation here.</p>
        </div>
        <span className="support-live-pill">
          <i /> Replies appear in your inbox
        </span>
      </header>

      {error && (
        <div className="support-alert support-alert-error" role="alert">
          <CircleHelp size={17} /> {error}
        </div>
      )}
      {notice && (
        <div className="support-alert support-alert-success" role="status">
          <MessageCircle size={17} /> {notice}
        </div>
      )}

      <div className="support-layout">
        <div className="support-side-column">
          <form
            className="support-panel support-new-ticket"
            onSubmit={createTicket}
          >
            <div className="support-panel-heading">
              <span className="support-panel-icon">
                <MessageCircle size={18} />
              </span>
              <div>
                <h2>Start a conversation</h2>
                <p>Our team will reply to your PayLink inbox.</p>
              </div>
            </div>
            <label className="support-field">
              <span>Subject</span>
              <input
                maxLength={160}
                onChange={(event) => setSubject(event.target.value)}
                placeholder="What do you need help with?"
                required
                value={subject}
              />
            </label>
            <label className="support-field">
              <span>Message</span>
              <textarea
                maxLength={5000}
                onChange={(event) => setNewMessage(event.target.value)}
                placeholder="Tell us a little more so we can help."
                required
                rows={4}
                value={newMessage}
              />
            </label>
            <button
              className="button button-primary support-submit"
              disabled={isSending}
              type="submit"
            >
              {isSending ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <Send size={16} />
              )}
              Send to support
            </button>
          </form>

          <section className="support-panel support-ticket-list-panel">
            <div className="support-panel-heading">
              <span className="support-panel-icon">
                <Clock3 size={18} />
              </span>
              <div>
                <h2>Your conversations</h2>
                <p>{tickets.length} recent support requests</p>
              </div>
            </div>
            {isLoading ? (
              <div className="support-empty">
                <LoaderCircle className="spin" size={20} />
                Loading your conversations…
              </div>
            ) : tickets.length === 0 ? (
              <div className="support-empty">
                You haven’t contacted support yet.
              </div>
            ) : (
              <div className="support-ticket-list">
                {tickets.map((ticket) => (
                  <button
                    aria-current={
                      selectedTicketId === ticket.id ? "true" : undefined
                    }
                    className={`support-ticket-item ${selectedTicketId === ticket.id ? "support-ticket-selected" : ""}`}
                    key={ticket.id}
                    onClick={() => setSelectedTicketId(ticket.id)}
                    type="button"
                  >
                    <span className="support-ticket-item-top">
                      <strong>{ticket.subject}</strong>
                      <span
                        className={`support-status status-${ticket.status.toLowerCase()}`}
                      >
                        {ticket.status}
                      </span>
                    </span>
                    <small>
                      {ticket.messages[0]?.message ?? "No messages yet"}
                    </small>
                    <time>{formatDate(ticket.updatedAt)}</time>
                  </button>
                ))}
              </div>
            )}
          </section>
        </div>

        <section className="support-panel support-thread-panel">
          {selectedTicket ? (
            <>
              <div className="support-thread-heading">
                <div>
                  <p className="eyebrow">
                    SUPPORT REQUEST #{selectedTicket.id}
                  </p>
                  <h2>{selectedTicket.subject}</h2>
                </div>
                <span
                  className={`support-status status-${selectedTicket.status.toLowerCase()}`}
                >
                  {selectedTicket.status}
                </span>
              </div>
              <div className="support-message-list">
                {selectedTicket.messages.map((message) => (
                  <article
                    className={`support-message ${message.sender.id === accountId ? "support-message-own" : ""}`}
                    key={message.id}
                  >
                    <div className="support-message-meta">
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
              <form className="support-reply-form" onSubmit={sendReply}>
                <label className="support-field">
                  <span>Reply to this conversation</span>
                  <textarea
                    maxLength={5000}
                    onChange={(event) => setReply(event.target.value)}
                    placeholder="Write a reply…"
                    required
                    rows={3}
                    value={reply}
                  />
                </label>
                <button
                  className="button button-primary support-submit"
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
            <div className="support-thread-empty">
              <img
                className="mascot-illustration mascot-float support-empty-mascot"
                src="/mascots/security-shield.png"
                alt=""
                aria-hidden="true"
              />
              <h2>Select a conversation</h2>
              <p>
                Start a new request or choose one of your conversations to view
                replies.
              </p>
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
