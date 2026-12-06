export type Log = (level: "info" | "warn" | "error", msg: string, fields?: Record<string, unknown>) => void;

/** One JSON object per line — readable in Render's log viewer and greppable. */
export const jsonLog: Log = (level, msg, fields = {}) => {
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields });
  (level === "error" ? console.error : console.log)(line);
};
