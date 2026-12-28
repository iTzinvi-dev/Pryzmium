import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { extractOtpDigits, OTP_LENGTH } from '../lib/otp-input.ts';

interface OtpVerificationPanelProps {
  email: string;
  error: string | null;
  submitting: boolean;
  resendAvailableAtMs: number;
  onSubmit: (code: string) => Promise<void>;
  onResend: () => Promise<void>;
  onChangeEmail: () => Promise<void>;
}

export function OtpVerificationPanel({
  email,
  error,
  submitting,
  resendAvailableAtMs,
  onSubmit,
  onResend,
  onChangeEmail
}: OtpVerificationPanelProps) {
  const [code, setCode] = useState('');
  const [focused, setFocused] = useState(false);
  const [pasteHint, setPasteHint] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const inputRef = useRef<HTMLInputElement | null>(null);
  const submittedCodeRef = useRef<string | null>(null);
  const submittingRef = useRef(submitting);
  const onSubmitRef = useRef(onSubmit);
  const remainingSec = Math.max(0, Math.ceil((resendAvailableAtMs - nowMs) / 1000));
  const activeIndex = Math.min(code.length, OTP_LENGTH - 1);

  submittingRef.current = submitting;
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const canSubmit = useMemo(() => code.length === OTP_LENGTH && !submitting, [code.length, submitting]);

  const updateCode = (raw: string) => {
    setCode(extractOtpDigits(raw));
    setPasteHint(null);
  };

  const submitCode = async (nextCode: string, source: 'auto' | 'manual') => {
    if (nextCode.length !== OTP_LENGTH || submittingRef.current) return;
    if (source === 'auto' && submittedCodeRef.current === nextCode) return;
    submittedCodeRef.current = nextCode;
    await onSubmitRef.current(nextCode);
  };

  useEffect(() => {
    if (code.length < OTP_LENGTH) {
      submittedCodeRef.current = null;
      return;
    }
    void submitCode(code, 'auto');
  }, [code]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    await submitCode(code, 'manual');
  };

  const handleClipboardPaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      const next = extractOtpDigits(text);
      if (next.length !== OTP_LENGTH) {
        setPasteHint('No 6-digit code found on the clipboard.');
        inputRef.current?.focus();
        return;
      }
      setPasteHint(null);
      setCode(next);
    } catch {
      setPasteHint('Clipboard access was blocked. Paste the code into the boxes instead.');
      inputRef.current?.focus();
    }
  };

  return (
    <form onSubmit={(event) => void handleSubmit(event)} className="flex flex-col gap-4">
      <div className="space-y-1">
        <h2 id="otp-heading" className="font-display text-xl font-semibold tracking-[-0.03em] theme-text-primary">
          Verify your email
        </h2>
        <p className="text-xs theme-text-secondary leading-relaxed">
          Enter the 6-digit code sent to <span className="theme-text-primary">{email}</span>. The code expires in 10 minutes.
        </p>
      </div>

      {error && (
        <div
          role="alert"
          aria-live="polite"
          className="rounded-lg border theme-border theme-elevated px-3.5 py-2.5 text-xs theme-text-primary"
        >
          {error}
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <label htmlFor="otp-code" className="text-xs font-medium theme-text-secondary">
            Verification code
          </label>
          <button
            type="button"
            onClick={() => void handleClipboardPaste()}
            disabled={submitting}
            className="inline-flex h-8 items-center justify-center rounded-md border theme-border theme-elevated theme-hover px-2.5 text-xs font-medium theme-text-primary disabled:opacity-50"
          >
            Paste
          </button>
        </div>

        <div className="relative">
          <div className="grid grid-cols-6 gap-2" aria-hidden="true">
            {Array.from({ length: OTP_LENGTH }, (_, index) => {
              const digit = code[index] || '';
              const active = focused && index === activeIndex;
              return (
                <div
                  key={index}
                  className={`relative flex h-12 items-center justify-center rounded-lg border theme-canvas text-lg font-medium tabular-nums theme-text-primary ${
                    active
                      ? 'border-[var(--accent-primary)] ring-2 ring-[var(--accent-primary)]'
                      : 'theme-border'
                  }`}
                >
                  {digit}
                  {active && !digit && (
                    <span className="absolute h-5 w-px animate-pulse bg-[var(--accent-primary)]" />
                  )}
                </div>
              );
            })}
          </div>
          <input
            ref={inputRef}
            id="otp-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            autoCorrect="off"
            spellCheck={false}
            pattern="[0-9]*"
            maxLength={OTP_LENGTH}
            value={code}
            aria-label="6-digit verification code"
            onChange={(event) => updateCode(event.target.value)}
            onPaste={(event) => {
              event.preventDefault();
              updateCode(event.clipboardData.getData('text'));
            }}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="absolute inset-0 h-full w-full opacity-0"
            style={{ fontSize: 16, caretColor: 'transparent', color: 'transparent' }}
          />
        </div>

        {pasteHint && (
          <p role="status" className="text-xs theme-text-secondary">
            {pasteHint}
          </p>
        )}
      </div>

      <button
        type="submit"
        disabled={!canSubmit}
        className="inline-flex h-11 w-full items-center justify-center rounded-lg theme-btn-primary px-4 text-sm font-medium disabled:opacity-50"
      >
        {submitting ? 'Verifying…' : 'Verify email'}
      </button>

      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          disabled={remainingSec > 0 || submitting}
          onClick={() => void onResend()}
          className="inline-flex h-11 items-center justify-center rounded-lg border theme-border theme-elevated theme-hover px-3 text-xs font-medium theme-text-primary disabled:opacity-50"
        >
          {remainingSec > 0 ? `Resend in ${remainingSec}s` : 'Resend code'}
        </button>
        <button
          type="button"
          onClick={() => void onChangeEmail()}
          className="inline-flex h-11 items-center justify-center rounded-lg px-3 text-xs font-medium theme-text-secondary theme-hover"
        >
          Change email
        </button>
      </div>
    </form>
  );
}
