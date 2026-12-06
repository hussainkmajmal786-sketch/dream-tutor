/** What to insert/delete in student_subjects to go from `current` to `next`. */
export function diffSelection(
  current: string[],
  next: string[],
  allowed: string[],
): { add: string[]; remove: string[] } {
  const ok = new Set(allowed);
  const have = new Set(current);
  const want = new Set(next.filter((id) => ok.has(id)));
  return {
    add: [...want].filter((id) => !have.has(id)),
    remove: [...have].filter((id) => !want.has(id)),
  };
}
