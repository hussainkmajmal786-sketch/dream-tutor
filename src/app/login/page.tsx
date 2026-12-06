import type { Metadata } from "next";
import { Suspense } from "react";
import { safeNextPath } from "@/lib/auth-validate";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

async function Form({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return <LoginForm next={safeNextPath(next)} />;
}

export default function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center px-5 py-10">
      <h1 className="text-2xl font-bold">Sign in to Dream Tutor</h1>
      <p className="mt-1 mb-6 text-ink-soft">New here? The same code creates your account.</p>
      <div className="sheet p-5">
        <Suspense fallback={<div className="h-40" />}>
        <Form searchParams={searchParams} />
        </Suspense>
      </div>
    </main>
  );
}
