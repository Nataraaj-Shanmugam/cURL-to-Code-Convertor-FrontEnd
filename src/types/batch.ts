import type { ParsedCurl } from "@/types/curl";

/** A cURL command that parsed successfully, before it becomes an editable batch item. */
export interface ParsedCurlEntry {
  parsed: ParsedCurl;
  originalCurl: string;
  /** Kept from an import or a saved copy, because the suite's flows refer to it. A new one is made when absent. */
  id?: string;
}

/** A cURL command the parse endpoint rejected (or that never reached it). */
export interface BatchParseFailure {
  /** 0-based position among the commands that were submitted for parsing. */
  index: number;
  /** 0-based position among the commands of one box, when it held several. */
  part?: number;
  curl: string;
  message: string;
}

export interface BatchItem {
  id: string;
  originalCurl: string;
  parsed: ParsedCurl;
  /** The normalised request as it was loaded; `parsed` differing from it means the item was edited. */
  baseline?: ParsedCurl;
  name: string;
}

export interface BatchEditorState {
  items: BatchItem[];
  /** Id (not index) of the selected item, so removals can never shift the selection. */
  selectedId: string | null;
}
