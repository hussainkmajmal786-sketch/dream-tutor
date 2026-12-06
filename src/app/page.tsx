import Link from "next/link";

// A sample of what a student finds in the morning — the product, shown instead of described.
const SAMPLE_PACK = [
  { time: "6:30 am", subject: "Microcontrollers", title: "Timer modes, from your notes of 12 Dec", meta: "Audio · 8 min" },
  { time: "6:38 am", subject: "Maths for Electrical Science 4", title: "Quick quiz: Laplace transforms", meta: "5 questions" },
  { time: "10:05 pm", subject: "Microcontrollers", title: "Night recap: what you got wrong today", meta: "Audio · 4 min" },
];

export default function Landing() {
  return (
    <main className="mx-auto max-w-xl px-5 pt-10 pb-16">
      <p className="text-lg font-bold">Dream Tutor</p>

      <h1 className="mt-10 text-[2.4rem] leading-[1.1] font-bold tracking-tight">
        <span className="marker">Tomorrow&rsquo;s classes</span>, made from tonight&rsquo;s notes.
      </h1>
      <p className="mt-4 max-w-prose text-lg text-ink-soft">
        Photograph your notes. While you sleep, Dream Tutor turns them into short audio classes and quizzes on the
        topics you&rsquo;re about to forget. For KTU ECE S4.
      </p>

      <section aria-label="Example morning pack" className="sheet mt-8 overflow-hidden">
        <p className="border-b border-grid px-4 py-2 text-sm font-bold text-ink-soft">Waiting for you on Tuesday</p>
        <ol>
          {SAMPLE_PACK.map((item) => (
            <li key={item.time} className="grid grid-cols-[4.5rem_1fr] gap-3 border-b border-grid px-4 py-3 last:border-0">
              <span className="pt-0.5 text-sm tabular-nums text-ink-faint">{item.time}</span>
              <span>
                <span className="block text-sm text-ink-soft">{item.subject}</span>
                <span className="block font-bold">{item.title}</span>
                <span className="block text-sm text-ink-faint">{item.meta}</span>
              </span>
            </li>
          ))}
        </ol>
      </section>

      <div className="mt-8 flex flex-wrap items-center gap-3">
        <Link href="/login" className="btn-primary">
          Get started
        </Link>
        <span className="text-sm text-ink-soft">Free for the S4 pilot. No app store needed.</span>
      </div>

      <p className="mt-12 max-w-prose text-sm text-ink-faint">
        Your notes stay private to you. Every lesson shows where its facts came from.
      </p>
    </main>
  );
}
