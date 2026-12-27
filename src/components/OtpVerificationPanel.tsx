import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { applyOtpDigits, extractOtpDigits, OTP_LENGTH } from '../lib/otp-input.ts';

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
  const [digits, setDigits] = useState(['', '', '', '', '', '']);
  const [nowMs, setNowMs] = useState(Date.now());
  const inputsRef = useRef<Array<HTMLInputElement | null>>([]);
  const submittedCodeRef = useRef<string | null>(null);
  const submittingRef = useRef(submitting);
  const onSubmitRef = useRef(onSubmit);
  const code = digits.join('');
  const remainingSec = Math.max(0, Math.ceil((resendAvailableAtMs - nowMs) / 1000));

  submittingRef.current = submitting;
  onSubmitRef.current = onSubmit;

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    inputsRef.current[0]?.focus();
  }, []);

  const canSubmit = useMemo(() => code.length === OTP_LENGTH && !submitting, [code.length, submitting]);

  const focusBox = (index: number) => {
    inputsRef.current[index]?.focus();
    inputsRef.current[index]?.select();
  };

  const commitDigits = (next: string[], focusIndex: number) => {
    setDigits(next);
    focusBox(focusIndex);
  };

  const applyIncomingCode = (startIndex: number, raw: string) => {
    const incoming = extractOtpDigits(raw);
    if (!incoming) {
      const next = [...digits];
      next[startIndex] = '';
      setDigits(next);
      return;
    }
    if (incoming.length === 1) {
      const next = [...digits];
      next[startIndex] = incoming;
      setDigits(next);
      if (startIndex < OTP_LENGTH - 1) focusBox(startIndex + 1);
      return;
    }
    const applied = applyOtpDigits(digits, startIndex, incoming);
    commitDigits(applied.digits, applied.focusIndex);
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

      <fieldset className="space-y-2">
        <legend className="text-xs font-medium theme-text-secondary">Verification code</legend>
        <div className="grid grid-cols-6 gap-2">
          {digits.map((digit, index) => (
            <input
              key={index}
              ref={(node) => {
                inputsRef.current[index] = node;
              }}
              type="text"
              inputMode="numeric"
              autoComplete={index === 0 ? 'one-time-code' : 'off'}
              autoCorrect="off"
              spellCheck={false}
              maxLength={OTP_LENGTH}
              aria-label={`Digit ${index + 1} of 6`}
              value={digit}
              onPaste={(event) => {
                event.preventDefault();
                applyIncomingCode(index, event.clipboardData.getData('text'));
              }}
              onChange={(event) => {
                applyIncomingCode(index, event.target.value);
              }}
              onKeyDown={(event) => {
                if (event.key === 'Backspace' && !digits[index] && index > 0) {
                  inputsRef.current[index - 1]?.focus();
                }
              }}
              className="h-12 w-full rounded-lg border theme-border theme-canvas text-center text-lg font-medium tabular-nums theme-text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-primary)]"
            />
          ))}
        </div>
      </fieldset>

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
