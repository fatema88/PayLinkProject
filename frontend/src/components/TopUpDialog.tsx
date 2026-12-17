import { useState, type FormEvent } from "react";
import { ArrowRight, Check, CreditCard, LoaderCircle, X } from "lucide-react";
import { apiRequest, getErrorMessage, type TopUpResponse } from "../api";

interface TopUpDialogProps {
  token: string;
  onClose: () => void;
  onCompleted: (response: TopUpResponse) => void;
}

export default function TopUpDialog({
  token,
  onClose,
  onCompleted,
}: TopUpDialogProps) {
  const [amount, setAmount] = useState("500.00");
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [topUp, setTopUp] = useState<TopUpResponse | null>(null);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);
    try {
      const response = await apiRequest<TopUpResponse>("/wallet/top-ups", {
        method: "POST",
        token,
        body: {
          amount,
          paymentMethod: "SimulatedCard",
          simulatedCardResult: "Approved",
        },
      });
      if (response.topUp.status !== "Completed") {
        setError("The simulated card was declined. No money was added.");
        return;
      }
      setTopUp(response);
      onCompleted(response);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <div
      className="modal-backdrop modal-backdrop-top"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        aria-labelledby="topup-dialog-title"
        aria-modal="true"
        className="modal-card topup-dialog"
        role="dialog"
      >
        <div className="modal-header">
          <span className="modal-header-spacer" />
          <button
            aria-label="Close dialog"
            className="icon-button"
            onClick={onClose}
            type="button"
          >
            <X size={19} />
          </button>
        </div>
        <div className="modal-title-block">
          <span className="modal-symbol">
            <CreditCard size={20} />
          </span>
          <p className="eyebrow">WALLET TOP-UP</p>
          <h2 id="topup-dialog-title">{topUp ? "Money added" : "Add money"}</h2>
          <p className="modal-subtitle">
            {topUp
              ? "Your wallet balance is ready to use."
              : "Add funds to your PayLink wallet."}
          </p>
        </div>

        {topUp ? (
          <div className="payment-result result-success">
            <img
              className="mascot-illustration mascot-float result-mascot"
              src="/mascots/savings.png"
              alt=""
              aria-hidden="true"
            />
            <span className="result-icon">
              <Check size={24} />
            </span>
            <strong>{formatMoney(topUp.topUp.amount)} added</strong>
            <span>
              New balance {formatMoney(topUp.wallet.availableBalance)}
            </span>
            <button
              className="button button-primary full-button"
              onClick={onClose}
              type="button"
            >
              Done
            </button>
          </div>
        ) : (
          <form className="modal-form" onSubmit={submit}>
            <label className="form-field">
              <span>Amount (EGP)</span>
              <div className="amount-input-wrap">
                <span>EGP</span>
                <input
                  autoFocus
                  inputMode="decimal"
                  min="1"
                  onChange={(event) => setAmount(event.target.value)}
                  required
                  step="0.01"
                  type="number"
                  value={amount}
                />
              </div>
            </label>
            <div className="demo-card-note">
              <span className="demo-card-icon">
                <CreditCard size={18} />
              </span>
              <span>
                <strong>Simulated card</strong>
                <small>Development payment only</small>
              </span>
              <span className="demo-card-badge">DEMO</span>
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="button button-primary full-button"
              disabled={isSubmitting}
            >
              {isSubmitting ? (
                <LoaderCircle className="spin" size={18} />
              ) : null}
              Add {formatMoney(amount || "0")}
              {!isSubmitting && <ArrowRight size={17} />}
            </button>
            <p className="form-footnote">
              This local demo does not charge a real card.
            </p>
          </form>
        )}
      </section>
    </div>
  );
}

function formatMoney(value: string | number) {
  return new Intl.NumberFormat("en-EG", {
    style: "currency",
    currency: "EGP",
    minimumFractionDigits: 2,
  }).format(Number(value));
}
