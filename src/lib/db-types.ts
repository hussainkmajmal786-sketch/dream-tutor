export type UploadKind = "notes" | "question_paper" | "reference";
export type UploadStatus = "pending" | "uploaded" | "failed";

export type Subject = { id: string; code: string; name: string; verified: boolean; sort: number };

export type UploadRow = {
  id: string;
  subject_id: string;
  kind: UploadKind;
  original_name: string;
  size_bytes: number;
  status: UploadStatus;
  created_at: string;
};

export const KIND_LABEL: Record<UploadKind, string> = {
  notes: "Class notes",
  question_paper: "Question paper",
  reference: "Other reference",
};
