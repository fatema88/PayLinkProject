import { useState, type FormEvent } from "react";
import { ArrowRight, LockKeyhole, Sparkles, WalletCards } from "lucide-react";
import { apiRequest, getErrorMessage, type LoginResponse } from "../api";

interface AuthScreenProps {
  onAuthenticated: (session: LoginResponse) => void;
}

export default function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [isRegistering, setIsRegistering] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accountType, setAccountType] = useState<"Customer" | "Agent">(
    "Customer",
  );
  const [error, setError] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setIsSubmitting(true);

    try {
      if (isRegistering) {
        await apiRequest("/auth/register", {
          method: "POST",
          body: { name, email, phone, password, accountType },
        });
      }

      const session = await apiRequest<LoginResponse>("/auth/login", {
        method: "POST",
        body: { email, password },
      });
      onAuthenticated(session);
    } catch (requestError) {
      setError(getErrorMessage(requestError));
    } finally {
      setIsSubmitting(false);
    }
  }

  function toggleMode() {
    setError("");
    setIsRegistering((current) => !current);
  }

  return (
    <main className="auth-page">
      <section className="auth-showcase">
        <a className="brand brand-light" href="/" aria-label="PayLink home">
          <span className="brand-mark">
            <WalletCards size={21} />
          </span>
          <span>paylink</span>
        </a>

        <div className="showcase-copy">
          <span className="eyebrow eyebrow-light">
            <Sparkles size={14} /> MONEY, MADE SIMPLE
          </span>
          <h1>Everything you need. All in one flow.</h1>
          <p>
            Move money, pay bills, and stay in control with a wallet that works
            around you.
          </p>
        </div>

        <div className="showcase-card" aria-hidden="true">
          <div className="showcase-card-top">
            <span className="showcase-chip" />
            <span className="showcase-card-label">PAYLINK WALLET</span>
          </div>
          <div className="showcase-card-balance">
            <span>YOUR EVERYDAY WALLET</span>
            <strong>
              EGP <i>••••••</i>
            </strong>
          </div>
          <div className="showcase-card-bottom">
            <span>PAY. SEND. BREATHE.</span>
            <span className="card-orbit">
              <span />
            </span>
          </div>
          <div className="showcase-mascot mascot-stage">
            <img
              className="mascot-illustration mascot-float"
              src="/mascots/welcome-identity.png"
              alt=""
            />
          </div>
        </div>

        <div className="showcase-footnote">
          <span className="online-dot" /> Your money, in flow
        </div>
      </section>

      <section className="auth-panel">
        <div className="auth-panel-mobile-brand">
          <a className="brand" href="/" aria-label="PayLink home">
            <span className="brand-mark">
              <WalletCards size={21} />
            </span>
            <span>paylink</span>
          </a>
        </div>
        <div className="auth-form-wrap">
          <div className="auth-heading">
            <span className="auth-icon">
              <LockKeyhole size={19} />
            </span>
            <p className="eyebrow">WELCOME TO PAYLINK</p>
            <h2>{isRegistering ? "Create your account" : "Welcome back"}</h2>
            <p className="auth-subtitle">
              {isRegistering
                ? "A better way to handle your money starts here."
                : "Sign in to pick up right where you left off."}
            </p>
          </div>

          <form className="auth-form" onSubmit={submit}>
            {isRegistering && (
              <>
                <label className="form-field">
                  <span>Full name</span>
                  <input
                    autoComplete="name"
                    maxLength={120}
                    onChange={(event) => setName(event.target.value)}
                    placeholder="Your name"
                    required
                    value={name}
                  />
                </label>
                <label className="form-field">
                  <span>Mobile number</span>
                  <input
                    autoComplete="tel"
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="+201012345678"
                    required
                    type="tel"
                    value={phone}
                  />
                </label>
              </>
            )}
            {isRegistering && (
              <label className="form-field">
                <span>Account type</span>
                <select
                  onChange={(event) =>
                    setAccountType(
                      event.target.value === "Agent" ? "Agent" : "Customer",
                    )
                  }
                  value={accountType}
                >
                  <option value="Customer">Customer</option>
                  <option value="Agent">Agent</option>
                </select>
              </label>
            )}
            <label className="form-field">
              <span>Email address</span>
              <input
                autoComplete="email"
                onChange={(event) => setEmail(event.target.value)}
                placeholder="you@example.com"
                required
                type="email"
                value={email}
              />
            </label>
            <label className="form-field">
              <span>Password</span>
              <input
                autoComplete={
                  isRegistering ? "new-password" : "current-password"
                }
                maxLength={128}
                minLength={isRegistering ? 12 : undefined}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={
                  isRegistering ? "At least 12 characters" : "Your password"
                }
                required
                type="password"
                value={password}
              />
            </label>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <button
              className="button button-primary auth-submit"
              disabled={isSubmitting}
            >
              {isSubmitting
                ? "Please wait…"
                : isRegistering
                  ? "Create account"
                  : "Sign in"}
              {!isSubmitting && <ArrowRight size={17} />}
            </button>
          </form>

          <p className="auth-toggle">
            {isRegistering ? "Already have an account?" : "New to PayLink?"}{" "}
            <button onClick={toggleMode} type="button">
              {isRegistering ? "Sign in" : "Create an account"}
            </button>
          </p>
          <p className="auth-security">
            <img src="/mascots/security-shield.png" alt="" aria-hidden="true" />
            <span>Your account is protected with secure sign-in.</span>
          </p>
        </div>
      </section>
    </main>
  );
}
