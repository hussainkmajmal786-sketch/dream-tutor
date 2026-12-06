export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

export type TopicVec = { id: string; embedding: number[] };

/** Nearest syllabus topic; null when nothing is similar enough (shown as "not matched yet"). */
export function mapTopic(vec: number[], topics: TopicVec[], minScore = 0.55): { topicId: string | null; score: number } {
  let best: { topicId: string | null; score: number } = { topicId: null, score: 0 };
  for (const t of topics) {
    const s = cosine(vec, t.embedding);
    if (s > best.score) best = { topicId: t.id, score: s };
  }
  return best.score >= minScore ? best : { topicId: null, score: Math.max(0, best.score) };
}
