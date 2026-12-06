import type { Metadata } from "next";

export const metadata: Metadata = { title: "Offline" };

export default function OfflinePage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6">
      <h1 className="text-2xl font-bold">You&rsquo;re offline</h1>
      <p className="mt-2 text-ink-soft">
        Dream Tutor needs a connection to sign in, upload notes or fetch new lessons. Check your mobile
        data or Wi‑Fi, then try again.
      </p>
      <a href="/home" className="btn-primary mt-6 self-start">
        Try again
      </a>
    </main>
  );
}
