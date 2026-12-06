"use client";

import { useActionState } from "react";
import { sendCode, verifyCode, type LoginState } from "@/app/auth/actions";

async function loginAction(prev: LoginState, formData: FormData): Promise<LoginState> {
  if (formData.get("intent") === "restart") return { step: "email" };
  return prev.step === "email" ? sendCode(prev, formData) : verifyCode(prev, formData);
}

export function LoginForm({ next }: { next: string | null }) {
  const [state, action, pending] = useActionState<LoginState, FormData>(loginAction, { step: "email" });

  return (
    <form action={action} className="space-y-4" noValidate>
      {state.step === "email" ? (
        <>
          <input type="hidden" name="next" value={next ?? ""} />
          <label className="block">
            <span className="text-sm text-slate-300">Your email</span>
            <input
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              required
              className="field mt-1"
              placeholder="you@example.com"
            />
          </label>
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Sending…" : "Send me a code"}
          </button>
        </>
      ) : (
        <>
          <p className="text-sm text-slate-300">
            We sent a 6-digit code to <strong className="text-white">{state.email}</strong>. Type it here — no need to
            open any link.
          </p>
          <label className="block">
            <span className="text-sm text-slate-300">6-digit code</span>
            <input
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9 ]*"
              maxLength={7}
              required
              autoFocus
              className="field mt-1 text-center text-2xl tracking-[0.4em]"
            />
          </label>
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Checking…" : "Sign in"}
          </button>
          <button name="intent" value="restart" className="btn-ghost w-full" disabled={pending}>
            Use a different email
          </button>
        </>
      )}
      {state.error && (
        <p role="alert" className="rounded-lg bg-rose-500/15 px-3 py-2 text-sm text-rose-200">
          {state.error}
        </p>
      )}
    </form>
  );
}
