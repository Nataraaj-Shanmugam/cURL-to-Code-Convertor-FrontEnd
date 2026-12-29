import { useState, useCallback } from "react";
import type { ParsedCurl } from "@/types/curl";
import { isForbiddenSegment } from "@/lib/utils/fieldPath";

export const VALID_SECTIONS = {
  query_params: "Query Parameters",
  headers: "Headers",
  cookies: "Cookies",
  form_data: "Form Data",
  auth: "Authentication",
  auth_config: "Auth Configuration",
  network_config: "Network Configuration",
  ssl_config: "SSL/TLS Configuration",
  proxy_config: "Proxy Configuration",
  transfer_config: "Transfer Configuration",
  protocol_config: "Protocol Configuration",
  output_config: "Output Configuration",
  ftp_config: "FTP Configuration",
  mail_config: "Mail Configuration",
  flags: "Flags",
  misc_flags: "Misc Flags",
};

/**
 * What Add Section offers: the parts of a request that reach the generated code, each once. FTP, mail, output and
 * protocol settings do not reach it, `auth` is the old name of `auth_config`, and the one flag the code uses
 * (skip the certificate check) is in SSL/TLS. A pasted command that has them still shows them.
 */
export const ADDABLE_SECTIONS: ReadonlyArray<readonly [string, string]> = [
  ["query_params", VALID_SECTIONS.query_params],
  ["headers", VALID_SECTIONS.headers],
  ["cookies", VALID_SECTIONS.cookies],
  ["data", "Request Body"],
  ["form_data", VALID_SECTIONS.form_data],
  ["auth_config", VALID_SECTIONS.auth_config],
  ["network_config", VALID_SECTIONS.network_config],
  ["ssl_config", VALID_SECTIONS.ssl_config],
  ["proxy_config", VALID_SECTIONS.proxy_config],
  ["transfer_config", VALID_SECTIONS.transfer_config],
];

/** The settings of a section that the generated code uses, offered as the entry's key is typed. */
export const SECTION_KEYS: Readonly<Record<string, readonly string[]>> = {
  auth_config: ["user", "password", "type", "bearer_token"],
  network_config: ["connect_timeout", "max_time"],
  ssl_config: ["insecure"],
  proxy_config: ["proxy", "proxy_user"],
  transfer_config: ["follow_redirects", "max_redirs", "user_agent", "referer"],
};

/** Settings the parser keeps one level down (`proxy_config.basic.proxy`), where the generators read them. */
const NESTED_SECTIONS = new Set(["proxy_config", "ssl_config"]);
const NUMBER_KEYS = new Set(["connect_timeout", "max_time", "max_redirs"]);
const SWITCH_KEYS = new Set(["follow_redirects", "compressed"]);

/** What was typed for a setting, as the parser would have stored it: `5` seconds, `false`, not their text. */
const settingValue = (key: string, text: string): unknown => {
  const value = text.trim();
  if (NUMBER_KEYS.has(key) && /^\d+(?:\.\d+)?$/.test(value)) return Number(value);
  if (SWITCH_KEYS.has(key) && /^(?:true|false)$/i.test(value)) return value.toLowerCase() === "true";
  return text;
};

// Typed helper — centralises the "no index signature on ParsedCurl" double-cast
export const getParsedField = (parsed: ParsedCurl, key: string): unknown =>
  (parsed as unknown as Record<string, unknown>)[key];

/** Groups built by the editor from top-level fields; they are not keys of the request. */
export const SYNTHETIC_SECTIONS = ["request", "context"];

/** Header names are case-insensitive (RFC 9110); every other section's keys are exact. */
export const findExistingKey = (section: string, record: unknown, key: string): string | undefined => {
  if (!record || typeof record !== "object" || Array.isArray(record)) return undefined;
  const keys = Object.keys(record);
  if (section === "headers") return keys.find(k => k.toLowerCase() === key.toLowerCase());
  return keys.includes(key) ? key : undefined;
};

export const useSectionManager = (
  parsed: ParsedCurl,
  setParsed: (next: ParsedCurl) => void,
  hasActiveFlags: (v: unknown) => boolean,
  hasValidData: (v: unknown) => boolean,
) => {
  const [openSections, setOpenSections] = useState<string[]>([]);
  const [showAddDialog, setShowAddDialog] = useState(false);
  const [addDialogSection, setAddDialogSection] = useState("");
  const [newKey, setNewKeyState] = useState("");
  const [newValue, setNewValue] = useState("");
  // Set when the key typed in Add Entry already exists: the dialog asks before replacing it.
  const [duplicateKey, setDuplicateKey] = useState<string | null>(null);
  const [addEntryError, setAddEntryError] = useState<string | null>(null);

  const setNewKey = useCallback((value: string) => {
    setNewKeyState(value);
    setDuplicateKey(null);
    setAddEntryError(null);
  }, []);
  const [showNewSectionDialog, setShowNewSectionDialog] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");

  const getValidSectionsFromData = useCallback(
    (data: ParsedCurl): string[] => {
      const valid: string[] = [];
      const skipKeys = [
        "method", "url", "base_url", "endpoint", "path_template",
        "raw_data", "data_raw", "data_type", "warnings", "form_data_literal", "data_binary_files", "all_options", "meta", "user_agent", "referer", "proxy", "test_design",
      ];

      const record = data as unknown as Record<string, unknown>;
      Object.keys(record).forEach(key => {
        if (skipKeys.includes(key)) return;
        const value = record[key];
        if (value === null || value === undefined) return;
        if (typeof value === "string" && value.trim() === "") return;

        if (key === "path_parameters") {
          if (Array.isArray(value) && value.length > 0) valid.push(key);
        } else if (key === "flags" || key === "misc_flags") {
          if (hasActiveFlags(value)) valid.push(key);
        } else if (key === "ssl_config") {
          if (hasValidData(value)) valid.push(key);
        } else if (key === "data") {
          if (typeof value === "object" && value !== null) {
            if (Array.isArray(value) ? value.length > 0 : Object.keys(value).length > 0)
              valid.push(key);
          } else if (value) {
            valid.push(key);
          }
        } else if (hasValidData(value)) {
          valid.push(key);
        }
      });
      return valid;
    },
    [hasActiveFlags, hasValidData],
  );

  const computeOpenSections = useCallback(
    (data: ParsedCurl): string[] => {
      const sectionsToOpen = [...getValidSectionsFromData(data)];
      const fixedKeys = ["method", "url", "base_url", "endpoint", "path_template"];
      const record = data as unknown as Record<string, unknown>;

      if (fixedKeys.some(k => record[k] !== undefined && record[k] !== null && record[k] !== ""))
        sectionsToOpen.unshift("request");

      if (record.user_agent || record.referer || record.proxy)
        sectionsToOpen.push("context");

      return sectionsToOpen;
    },
    [getValidSectionsFromData],
  );

  const getMissingSections = useCallback((): [string, string][] => {
    return ADDABLE_SECTIONS.map(([key, label]): [string, string] => [key, label]).filter(([key]) => {
      const sectionData = getParsedField(parsed, key);
      if (key === "data") {
        // A form is the body already.
        const hasForm = [parsed.form_data, parsed.form_files].some(f => f && Object.keys(f).length > 0);
        const isEmpty = !sectionData || (typeof sectionData === "object" && Object.keys(sectionData).length === 0);
        return isEmpty && !hasForm;
      }

      if (!sectionData) return true;

      if (typeof sectionData === "object" && !Array.isArray(sectionData))
        return Object.keys(sectionData).length === 0;

      if (Array.isArray(sectionData)) return sectionData.length === 0;

      return false;
    });
  }, [parsed]);

  const deleteSection = useCallback(
    (sectionKey: string) => {
      const newParsed = { ...parsed };
      delete (newParsed as unknown as Record<string, unknown>)[sectionKey];
      setParsed(newParsed);
      setOpenSections(prev => prev.filter(s => s !== sectionKey));
    },
    [parsed, setParsed],
  );

  const handleAddEntry = useCallback((section: string) => {
    // Request Details and Client Context group top-level fields; they have no entries of their own.
    if (SYNTHETIC_SECTIONS.includes(section)) return;
    setAddDialogSection(section);
    setNewKey("");
    setNewValue("");
    setShowAddDialog(true);
  }, [setNewKey]);

  const finishNewEntry = useCallback((newParsed: ParsedCurl) => {
    setParsed(newParsed);
    setOpenSections(prev =>
      prev.includes(addDialogSection) ? prev : [...prev, addDialogSection],
    );
    setShowAddDialog(false);
    setNewKey("");
    setNewValue("");
  }, [setParsed, addDialogSection, setNewKey]);

  /** Adds the entry; with `overwrite`, an existing (for headers: same-name, any case) key is replaced. */
  const saveNewEntry = useCallback((options?: { overwrite?: boolean }) => {
    const key = newKey.trim();
    if (!key || SYNTHETIC_SECTIONS.includes(addDialogSection) || isForbiddenSegment(addDialogSection)) return;
    if (isForbiddenSegment(key)) {
      setAddEntryError(`"${key}" can't be used as a key.`);
      return;
    }
    const isFlag = addDialogSection === "flags" || addDialogSection === "ssl_config";
    // Copy-on-write: only the request object and the edited section are copied (the editor's
    // states are immutable and share untouched sections with the undo history).
    const newParsed = { ...parsed };
    const record = newParsed as unknown as Record<string, unknown>;
    const existingSection = record[addDialogSection];
    if (NESTED_SECTIONS.has(addDialogSection)) {
      const outer = (existingSection ?? {}) as Record<string, unknown>;
      const basic = (outer.basic ?? {}) as Record<string, unknown>;
      if (!isFlag && (key in basic || key in outer) && !options?.overwrite) {
        setDuplicateKey(key);
        return;
      }
      const rest = { ...outer };
      delete rest[key];
      record[addDialogSection] = { ...rest, basic: { ...basic, [key]: isFlag ? true : newValue } };
      finishNewEntry(newParsed);
      return;
    }
    const current = Array.isArray(existingSection)
      ? [...(existingSection as unknown[])]
      : existingSection && typeof existingSection === "object"
        ? { ...(existingSection as Record<string, unknown>) }
        : existingSection;
    if (current !== existingSection) record[addDialogSection] = current;

    if (Array.isArray(current)) {
      // path_parameters is a list of { name, value }.
      current.push({ name: key, value: newValue });
    } else if (current && typeof current !== "object") {
      setAddEntryError("This section holds a single value; edit it instead.");
      return;
    } else {
      const section = (current || {}) as Record<string, unknown>;
      record[addDialogSection] = section;
      if (isFlag) {
        section[key] = true;
      } else {
        const existing = findExistingKey(addDialogSection, section, key);
        if (existing !== undefined && !options?.overwrite) {
          setDuplicateKey(existing);
          return;
        }
        if (existing !== undefined && existing !== key) delete section[existing];
        section[key] = addDialogSection.endsWith("_config") ? settingValue(key, newValue) : newValue;
      }
    }
    finishNewEntry(newParsed);
  }, [parsed, addDialogSection, newKey, newValue, finishNewEntry]);

  const handleAddSection = useCallback(() => {
    setShowNewSectionDialog(true);
    setNewSectionName("");
  }, []);

  const saveNewSection = useCallback(() => {
    if (!newSectionName.trim()) return;
    if (isForbiddenSegment(newSectionName.trim())) return;
    const newParsed = { ...parsed };
    const record = newParsed as unknown as Record<string, unknown>;
    record[newSectionName] = {};

    setParsed(newParsed);
    setOpenSections(prev =>
      prev.includes(newSectionName) ? prev : [...prev, newSectionName],
    );
    setShowNewSectionDialog(false);
    setNewSectionName("");
  }, [parsed, setParsed, newSectionName]);

  return {
    openSections,
    setOpenSections,
    showAddDialog,
    setShowAddDialog,
    addDialogSection,
    newKey,
    setNewKey,
    newValue,
    setNewValue,
    duplicateKey,
    addEntryError,
    showNewSectionDialog,
    setShowNewSectionDialog,
    newSectionName,
    setNewSectionName,
    computeOpenSections,
    getMissingSections,
    deleteSection,
    handleAddEntry,
    saveNewEntry,
    handleAddSection,
    saveNewSection,
  };
};
