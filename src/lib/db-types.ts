export type UploadKind = "notes" | "question_paper" | "reference";
export type UploadStatus = "pending" | "uploaded" | "failed";
/** Set by the worker once the file is uploaded. */
export type UploadProcessing = "waiting" | "reading" | "ready" | "failed" | "deferred";

export type Subject = { id: string; code: string; name: string; verified: boolean; sort: number };

export type UploadRow = {
  id: string;
  subject_id: string;
  kind: UploadKind;
  original_name: string;
  size_bytes: number;
  status: UploadStatus;
  processing: UploadProcessing;
  processing_error: string | null;
  page_count: number | null;
  low_confidence: boolean;
  created_at: string;
};

export const KIND_LABEL: Record<UploadKind, string> = {
  notes: "Class notes",
  question_paper: "Question paper",
  reference: "Other reference",
};
