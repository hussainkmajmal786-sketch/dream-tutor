import Link from "next/link";
import { signOut } from "@/app/auth/actions";
import { BottomNav } from "./nav";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <div className="mx-auto max-w-xl px-5 pt-4 pb-28">
      <header className="flex items-center justify-between">
        <Link href="/home" className="text-lg font-bold">
          Dream Tutor
        </Link>
        <form action={signOut}>
          <button className="text-sm text-ink-soft underline underline-offset-4">Sign out</button>
        </form>
      </header>
      {children}
      <BottomNav />
    </div>
  );
}
