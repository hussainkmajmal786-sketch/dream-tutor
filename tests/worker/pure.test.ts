import { describe, expect, it } from "vitest";
import { costUsd } from "../../worker/src/ai/cost";
import { FakeEmbedder } from "../../worker/src/ai/fake";
import { chunkPages } from "../../worker/src/ingest/chunk";
import { cosine, mapTopic } from "../../worker/src/index/topics";
import { istDayWindow, nextIstMidnight } from "../../worker/src/index/quota";

const para = (n: number, word = "signal") => Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ") + ".";

describe("chunkPages", () => {
  it("keeps short pages whole and never spans pages", () => {
    const out = chunkPages([
      { pageNo: 1, text: "Timers count clock pulses. Mode 0 is a 13-bit timer." },
      { pageNo: 2, text: "Interrupts let the CPU respond to events without polling." },
    ]);
    expect(out.map((c) => [c.pageNo, c.ord])).toEqual([
      [1, 0],
      [2, 1],
    ]);
    expect(out[0].content).toContain("13-bit");
  });

  it("splits long pages near the target size, with overlap, never mid-word", () => {
    const text = [para(150, "alpha"), para(150, "beta"), para(150, "gamma")].join("\n\n");
    const out = chunkPages([{ pageNo: 3, text }]);
    expect(out.length).toBeGreaterThan(1);
    for (const c of out) {
      expect(c.content.length).toBeLessThanOrEqual(1600);
      expect(c.pageNo).toBe(3);
      expect(text).toContain(c.content); // verbatim slice: no word cut
    }
    // overlap: the start of chunk 2 appears at the end of chunk 1
    const head = out[1].content.slice(0, 40);
    expect(out[0].content).toContain(head);
  });

  it("drops near-empty chunks (blank or [illegible]-only pages)", () => {
    expect(chunkPages([{ pageNo: 1, text: "   \n\n  " }, { pageNo: 2, text: "[illegible]" }])).toEqual([]);
  });

  it("passes Malayalam-English text through unchanged", () => {
    const text = "Timer overflow ആകുമ്പോൾ TF0 flag set ആകും. Interrupt enable ചെയ്താൽ ISR run ചെയ്യും.";
    expect(chunkPages([{ pageNo: 1, text }])[0].content).toBe(text);
  });
});

describe("topics", () => {
  it("cosine of identical unit vectors is 1", () => {
    expect(cosine([0.6, 0.8], [0.6, 0.8])).toBeCloseTo(1);
  });
  it("maps to the best topic above the threshold, else null", () => {
    const topics = [
      { id: "t1", embedding: [1, 0, 0] },
      { id: "t2", embedding: [0, 1, 0] },
    ];
    expect(mapTopic([0.9, 0.1, 0], topics, 0.55)).toEqual({ topicId: "t1", score: expect.closeTo(0.99, 1) });
    expect(mapTopic([0, 0, 1], topics, 0.55)).toEqual({ topicId: null, score: 0 });
    expect(mapTopic([1, 0, 0], [], 0.55)).toEqual({ topicId: null, score: 0 });
  });
});

describe("IST quota window", () => {
  it("23:59 IST and 00:01 IST fall in different days", () => {
    const before = new Date("2026-12-14T18:29:00Z"); // 23:59 IST on the 14th
    const after = new Date("2026-12-14T18:31:00Z"); // 00:01 IST on the 15th
    expect(istDayWindow(before).start.toISOString()).toBe("2026-12-13T18:30:00.000Z");
    expect(istDayWindow(after).start.toISOString()).toBe("2026-12-14T18:30:00.000Z");
    expect(nextIstMidnight(before).toISOString()).toBe("2026-12-14T18:30:00.000Z");
  });
});

describe("cost", () => {
  it("prices Flash-Lite per million tokens", () => {
    expect(costUsd("gemini-3.1-flash-lite", 1_000_000, 1_000_000)).toBeCloseTo(1.75);
    expect(costUsd("gemini-embedding-001", 1_000_000, 0)).toBeCloseTo(0.15);
    expect(costUsd("fake", 1000, 1000)).toBe(0);
  });
});

describe("FakeEmbedder", () => {
  it("is deterministic, unit length, and puts related text closer", async () => {
    const e = new FakeEmbedder();
    const { vectors } = await e.embed(["timer interrupt mode", "Timers and counters: timer modes", "Laplace transform of signals"], "document");
    expect(vectors[0]).toHaveLength(768);
    expect(Math.hypot(...vectors[0])).toBeCloseTo(1);
    expect(cosine(vectors[0], vectors[1])).toBeGreaterThan(cosine(vectors[0], vectors[2]));
    const again = await e.embed(["timer interrupt mode"], "document");
    expect(again.vectors[0]).toEqual(vectors[0]);
  });
});
