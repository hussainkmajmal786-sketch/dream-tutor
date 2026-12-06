"use client";

import { useActionState } from "react";
import type { Subject } from "@/lib/db-types";
import { saveSubjects, type SaveSubjectsState } from "./actions";

type Props = { subjects: Subject[]; picked: string[]; language: "en" | "ml-en"; welcome: boolean };

export function SubjectPicker({ subjects, picked, language, welcome }: Props) {
  const [state, action, pending] = useActionState<SaveSubjectsState, FormData>(saveSubjects, {});
  const chosen = new Set(picked);

  return (
    <form action={action} className="mt-6 space-y-8">
      {welcome && <input type="hidden" name="welcome" value="1" />}
      <fieldset>
        <legend className="text-lg font-bold">Your S4 subjects</legend>
        <ul className="sheet mt-3">
          {subjects.map((s) => (
            <li key={s.id} className="border-b border-grid last:border-0">
              <label className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-3">
                <input
                  type="checkbox"
                  name="subject"
                  value={s.id}
                  defaultChecked={chosen.has(s.id)}
                  className="size-5 shrink-0 accent-ink"
                />
                <span>
                  <span className="block font-bold">{s.name}</span>
                  <span className="block text-sm text-ink-faint">{s.code}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </fieldset>

      <fieldset>
        <legend className="text-lg font-bold">Explain lessons in</legend>
        <div className="sheet mt-3">
          {(
            [
              ["en", "English"],
              ["ml-en", "Malayalam–English mix"],
            ] as const
          ).map(([value, label]) => (
            <label key={value} className="flex min-h-14 cursor-pointer items-center gap-3 border-b border-grid px-4 last:border-0">
              <input type="radio" name="language" value={value} defaultChecked={language === value} className="size-5 accent-ink" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>

      {state.error && (
        <p role="alert" className="rounded-md bg-bad/10 px-3 py-2 text-sm text-bad">
          {state.error}
        </p>
      )}
      <button className="btn-primary w-full" disabled={pending}>
        {pending ? "Saving…" : welcome ? "Save and upload notes" : "Save subjects"}
      </button>
    </form>
  );
}
