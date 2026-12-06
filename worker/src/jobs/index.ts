import type { Handler } from "../runner";
import { ingestUpload } from "./ingest-upload";

export const handlers: Record<string, Handler> = {
  ingest_upload: ingestUpload,
};
