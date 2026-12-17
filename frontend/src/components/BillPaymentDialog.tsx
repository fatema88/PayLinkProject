import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CircleAlert,
  LoaderCircle,
  X,
  WalletCards,
} from "lucide-react";
import {
  apiRequest,
  getErrorMessage,
  type BillInquiry,
  type BillerService,
  type Payment,
  type Wallet,
} from "../api";

interface BillPaymentDialogProps {
  token: string;
  billerName: string;
  service: BillerService;
  wallet: Wallet | null;
  onClose: () => void;
  onPaid: (payment: Payment) => void;
  onAddFunds: () => void;
}

export default function BillPaymentDialog({
  token,
  billerName,
  service,
  wallet,
  onClose,
  onPaid,
  onAddFunds,
}: BillPaymentDialogProps) {
  const [fields, setFields] = useState<Record<string, string>>({});
  const [inquiry, setInquiry] = useState<BillInquiry | null>(null);
  const [paymentKey, setPaymentKey] = useState("");
  const [result, setResult] = useState<Payment | null>(null);
  const [error, setError] = useState("");
  const [isLoading, setIsLoading] = useState(false);

  async function submitInquiry(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsLoading(true);
    try {
      const response = await apiRequest<BillInquiry>("/bill-inquiries", {
        method: "POST",
        token,
        body: { serviceId: service.id, fields },
      });
      if (!response.found) {
        setError(
          "We couldn’t find a bill for these details. Check and try again.",
        );
        return;
      }
      setInquiry(response);
      setPaymentKey(window.crypto.randomUUID());
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsLoading(false);
    }
  }

  async function payBill() {
    if (!inquiry || !paymentKey) return;
    setError("");
    setIsLoading(true);
    try {
      const payment = await apiRequest<Payment>("/payments", {
        method: "POST",
        token,
        body: {
          billInquiryId: inquiry.inquiryId,
          idempotencyKey: paymentKey,
          fields,
        },
      });
      setResult(payment);
      onPaid(payment);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsLoading(false);
    }
  }

  const balance = Number(wallet?.availableBalance ?? 0);
  const total = Number(inquiry?.totalAmount ?? 0);
  const insufficientFunds = inquiry !== null && balance < total;
  const canPay = inquiry !== null && !insufficientFunds && result === null;

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <section
        aria-labelledby="bill-dialog-title"
        aria-modal="true"
        className="modal-card bill-dialog"
        role="dialog"
      >
        <div className="modal-header">
          {inquiry && !result ? (
            <button
              aria-label="Back to bill details"
              className="icon-button"
              onClick={() => setInquiry(null)}
              type="button"
            >
              <ArrowLeft size={19} />
            </button>
          ) : (
            <span className="modal-header-spacer" />
          )}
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
          <span className="modal-symbol bill-symbol">
            <ArrowRight size={20} />
          </span>
          <p className="eyebrow">{billerName.toUpperCase()}</p>
          <h2 id="bill-dialog-title">
            {result ? "Payment update" : service.serviceName}
          </h2>
          <p className="modal-subtitle">
            {result
              ? "Here’s the latest status from the biller."
              : "Enter the account details shown on your bill."}
          </p>
        </div>

        {result ? (
          <div
            className={`payment-result ${result.status === "Completed" ? "result-success" : "result-pending"}`}
          >
            {result.status === "Completed" && (
              <img
                className="mascot-illustration mascot-float result-mascot"
                src="/mascots/success-check.png"
                alt=""
                aria-hidden="true"
              />
            )}
            <span className="result-icon">
              {result.status === "Completed" ? (
                <Check size={24} />
              ) : (
                <CircleAlert size={24} />
              )}
            </span>
            <strong>
              {result.status === "Completed"
                ? "Payment complete"
                : `Payment ${result.status.toLowerCase()}`}
            </strong>
            <span>
              {formatMoney(result.totalAmount)} · Ref{" "}
              {result.billerReference ?? result.id}
            </span>
            {result.rejectionReason && (
              <p className="result-note">{result.rejectionReason}</p>
            )}
            {result.status === "Unknown" && (
              <p className="result-note">
                The biller’s response is still being confirmed. Check your
                activity before trying again.
              </p>
            )}
            <button
              className="button button-primary full-button"
              onClick={onClose}
              type="button"
            >
              Done
            </button>
          </div>
        ) : !inquiry ? (
          <form className="modal-form" onSubmit={submitInquiry}>
            {service.inputFields.map((field) => (
              <label className="form-field" key={field.fieldName}>
                <span>
                  {fieldLabel(field.fieldName)}
                  {field.isRequired && <i> *</i>}
                </span>
                <input
                  autoComplete="off"
                  inputMode={
                    /number|numeric/i.test(field.fieldType) ? "numeric" : "text"
                  }
                  onChange={(event) =>
                    setFields((current) => ({
                      ...current,
                      [field.fieldName]: event.target.value,
                    }))
                  }
                  placeholder={`Enter ${fieldLabel(field.fieldName).toLowerCase()}`}
                  required={field.isRequired}
                  type={
                    /phone|mobile|msisdn/i.test(field.fieldName)
                      ? "tel"
                      : "text"
                  }
                  value={fields[field.fieldName] ?? ""}
                />
              </label>
            ))}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="button button-primary full-button"
              disabled={isLoading}
            >
              {isLoading ? <LoaderCircle className="spin" size={18} /> : null}
              Check bill
              {!isLoading && <ArrowRight size={17} />}
            </button>
            <p className="form-footnote">
              Your details are sent to {billerName} to look up the bill.
            </p>
          </form>
        ) : (
          <div className="inquiry-summary">
            <div className="bill-reference">
              <span>Account reference</span>
              <strong>
                {inquiry.billerReference ?? `Inquiry #${inquiry.inquiryId}`}
              </strong>
            </div>
            <div className="summary-line">
              <span>Bill amount</span>
              <strong>{formatMoney(inquiry.billAmount)}</strong>
            </div>
            <div className="summary-line">
              <span>Service fee</span>
              <strong>{formatMoney(inquiry.serviceFee)}</strong>
            </div>
            <div className="summary-line summary-total">
              <span>Total to pay</span>
              <strong>{formatMoney(inquiry.totalAmount)}</strong>
            </div>
            <div className="wallet-source">
              <span className="wallet-source-icon">
                <span className="brand-mark">
                  <WalletCards size={16} />
                </span>
              </span>
              <span>
                <strong>PayLink wallet</strong>
                <small>
                  Available {formatMoney(wallet?.availableBalance ?? "0.00")}
                </small>
              </span>
              <span className="wallet-currency">
                {wallet?.currency ?? "EGP"}
              </span>
            </div>
            {insufficientFunds ? (
              <div className="insufficient-note">
                <p>
                  Your wallet needs {formatMoney(total - balance)} more to pay
                  this bill.
                </p>
                <button
                  className="button button-primary full-button"
                  onClick={onAddFunds}
                  type="button"
                >
                  Add money <ArrowRight size={17} />
                </button>
              </div>
            ) : (
              <button
                className="button button-primary full-button"
                disabled={!canPay || isLoading}
                onClick={payBill}
                type="button"
              >
                {isLoading ? <LoaderCircle className="spin" size={18} /> : null}
                Pay {formatMoney(inquiry.totalAmount)}
                {!isLoading && <ArrowRight size={17} />}
              </button>
            )}
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <p className="form-footnote">
              You’ll receive a notification when the payment is confirmed.
            </p>
          </div>
        )}
      </section>
    </div>
  );
}

function fieldLabel(value: string) {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]/g, " ")
    .replace(/^./, (letter) => letter.toUpperCase());
}

export function formatMoney(value: string | number) {
  return new Intl.NumberFormat("en-EG", {
    style: "currency",
    currency: "EGP",
    minimumFractionDigits: 2,
  }).format(Number(value));
}
