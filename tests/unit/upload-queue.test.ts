import { describe, expect, it } from "vitest";
import { runUploadQueue } from "@/lib/uploads/upload-queue";

const noWait = { delayMs: () => 0 };

describe("runUploadQueue", () => {
  it("one failing file never loses the others", async () => {
    const attempts: Record<string, number> = {};
    const res = await runUploadQueue(
      ["a", "bad", "c"],
      async (id) => {
        attempts[id] = (attempts[id] ?? 0) + 1;
        if (id === "bad") throw new Error("network");
      },
      { retries: 2, ...noWait },
    );
    expect(res).toEqual([
      { id: "a", ok: true },
      { id: "bad", ok: false, error: "network" },
      { id: "c", ok: true },
    ]);
    expect(attempts.bad).toBe(3);
    expect(attempts.a).toBe(1);
  });

  it("retries a flaky upload until it succeeds", async () => {
    let n = 0;
    const res = await runUploadQueue(["x"], async () => {
      if (++n < 3) throw new Error("timeout");
    }, { retries: 2, ...noWait });
    expect(res).toEqual([{ id: "x", ok: true }]);
  });

  it("never runs more than `concurrency` uploads at once", async () => {
    let live = 0;
    let peak = 0;
    await runUploadQueue(
      ["1", "2", "3", "4", "5"],
      async () => {
        live++;
        peak = Math.max(peak, live);
        await new Promise((r) => setTimeout(r, 5));
        live--;
      },
      { concurrency: 2, ...noWait },
    );
    expect(peak).toBe(2);
  });

  it("reports progress for each file as it finishes", async () => {
    const seen: string[] = [];
    await runUploadQueue(["a", "b"], async () => {}, { onSettled: (r) => seen.push(`${r.id}:${r.ok}`), ...noWait });
    expect(seen.sort()).toEqual(["a:true", "b:true"]);
  });
});
