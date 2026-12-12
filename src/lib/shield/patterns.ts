/**
 * Identifier patterns for the Sovereign Prompt Shield.
 *
 * Deterministic patterns only. No machine learning model. A match reduces
 * what can reach an AI system. It does not prove that every identifier was
 * found, so this is not full de-identification.
 *
 * The list merges the standalone Shield patterns with the ones proven in
 * CareIQ and CareCircle. Order is priority: when two rules match overlapping
 * text, the rule listed first keeps the span.
 */

export type Severity = "CRITICAL" | "HIGH" | "MEDIUM" | "LOW";

/** How a matched span is normalized before it is keyed into a token. */
export type Normalizer = "digits" | "name" | "text" | "value";

export interface Rule {
  /** Token prefix and audit category, for example PHONE. */
  type: string;
  /** Plain label shown to people. */
  label: string;
  severity: Severity;
  /** HIPAA Safe Harbor identifier number (1 to 18), when one applies. */
  hipaa?: number;
  source: string;
  flags: string;
  normalize: Normalizer;
  /** Optional veto for matches that are known false positives. */
  reject?: (match: string) => boolean;
}

/** An identifier value must contain a digit. Stops "license agreement" style hits. */
const HAS_DIGIT = String.raw`(?=[A-Z0-9-]*\d)`;

/** Words that follow "Patient" or a title in ordinary prose and are not names. */
const NOT_A_NAME = new Set([
  "access", "advocate", "care", "data", "education", "health", "id",
  "information", "name", "portal", "records", "safety", "services", "support",
]);

function firstNameWord(match: string): string {
  const parts = match.trim().split(/\s+/);
  return (parts[1] || "").toLowerCase().replace(/[^a-z]/g, "");
}

export const RULES: Rule[] = [
  {
    type: "EMAIL", label: "Email address", severity: "HIGH", hipaa: 6, normalize: "text",
    source: String.raw`\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b`, flags: "g",
  },
  {
    type: "URL", label: "Web address", severity: "LOW", hipaa: 14, normalize: "text",
    source: String.raw`\bhttps?:\/\/[^\s<>"']+`, flags: "g",
  },
  {
    type: "FAX", label: "Fax number", severity: "HIGH", hipaa: 5, normalize: "digits",
    source: String.raw`\bfax\s*[:#]?\s*(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}(?![\w-])`, flags: "gi",
  },
  {
    type: "SSN", label: "Social Security number", severity: "CRITICAL", hipaa: 7, normalize: "digits",
    source: String.raw`(?<![\w-])\d{3}[-.\s]\d{2}[-.\s]\d{4}(?![\w-])`, flags: "g",
  },
  {
    type: "SSN", label: "Social Security number", severity: "CRITICAL", hipaa: 7, normalize: "digits",
    source: String.raw`\b(?:ssn|social\s+security(?:\s+number)?)\s*[:#-]?\s*\d{9}(?![\w-])`, flags: "gi",
  },
  {
    type: "DOB", label: "Date of birth", severity: "CRITICAL", hipaa: 3, normalize: "digits",
    source: String.raw`\b(?:dob|date\s+of\s+birth|born(?:\s+on)?)\s*[:\s]\s*(?:is\s+)?\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}(?![\w-])`, flags: "gi",
  },
  {
    type: "TRIBAL_ID", label: "Tribal or enrollment ID", severity: "CRITICAL", hipaa: 18, normalize: "text",
    source: String.raw`\b(?:(?:CDIB|CHK)\s+)?(?:CHK|CDIB|CN|IHS|HIN)[-\s]?\d{2,4}[-\s]?\d{3,6}(?![\w-])`, flags: "gi",
  },
  {
    type: "TRIBAL_ID", label: "Tribal or enrollment ID", severity: "CRITICAL", hipaa: 18, normalize: "text",
    source: String.raw`\b(?:CHK|CDIB|IHS|HIN|CN)-${HAS_DIGIT}[A-Z0-9-]{3,}(?![\w-])`, flags: "g",
  },
  {
    type: "TRIBAL_ID", label: "Tribal or enrollment ID", severity: "CRITICAL", hipaa: 18, normalize: "value",
    source: String.raw`\b(?:tribal\s+(?:id|enrollment)|enrollment(?:\s+(?:number|no\.?|id))?|citizenship\s+(?:number|no\.?|id)|CDIB)\s*(?:is\s+)?[:#-]?\s*${HAS_DIGIT}[A-Z0-9-]{3,}(?![\w-])`, flags: "gi",
  },
  {
    type: "MRN", label: "Medical record number", severity: "CRITICAL", hipaa: 8, normalize: "value",
    source: String.raw`\b(?:MRN|medical\s+record(?:\s+(?:number|no\.?))?|record\s+number|patient\s+id|chart\s+no\.?)\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{4,}(?![\w-])`, flags: "gi",
  },
  {
    type: "PLAN_ID", label: "Health plan ID", severity: "CRITICAL", hipaa: 9, normalize: "value",
    source: String.raw`\b(?:member\s+id|policy\s+(?:no\.?|number)|plan\s+id|group\s+(?:no\.?|number))\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{4,}(?![\w-])`, flags: "gi",
  },
  {
    type: "ACCOUNT", label: "Account number", severity: "HIGH", hipaa: 10, normalize: "value",
    source: String.raw`\b(?:account|acct\.?)\s*(?:no\.?|number|#)?\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{6,}(?![\w-])`, flags: "gi",
  },
  {
    type: "LICENSE", label: "License or certificate number", severity: "HIGH", hipaa: 11, normalize: "value",
    source: String.raw`\b(?:license|lic\.?|certificate|cert\.?|DEA)\s*(?:no\.?|number|#)?\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{4,}(?![\w-])`, flags: "gi",
  },
  {
    type: "DEVICE_ID", label: "Device or serial number", severity: "MEDIUM", hipaa: 13, normalize: "value",
    source: String.raw`\b(?:S\/N|serial(?:\s+(?:no\.?|number))?|device\s+id)\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{6,}(?![\w-])`, flags: "gi",
  },
  {
    type: "ID", label: "Other unique ID", severity: "MEDIUM", hipaa: 18, normalize: "value",
    source: String.raw`\b(?:UID|unique\s+id|patient\s+code|beneficiary\s+code)\s*[:#]?\s*${HAS_DIGIT}[A-Z0-9-]{4,}(?![\w-])`, flags: "gi",
  },
  {
    type: "PHONE", label: "Phone number", severity: "HIGH", hipaa: 4, normalize: "digits",
    source: String.raw`(?<![\w-])(?:\+?1[-.\s]?)?(?:\(\d{3}\)\s?|\d{3}[-.\s]?)\d{3}[-.\s]?\d{4}(?![\w-])`, flags: "g",
  },
  {
    type: "SSN", label: "Social Security number", severity: "CRITICAL", hipaa: 7, normalize: "digits",
    source: String.raw`(?<![\w-])\d{9}(?![\w-])`, flags: "g",
  },
  {
    type: "RECORD_ID", label: "Record number", severity: "HIGH", hipaa: 8, normalize: "text",
    source: String.raw`\b[A-Z]{2}\d{6,10}\b`, flags: "g",
  },
  {
    type: "VIN", label: "Vehicle identifier", severity: "HIGH", hipaa: 12, normalize: "text",
    source: String.raw`\b(?=[A-HJ-NPR-Z0-9]*[A-HJ-NPR-Z])(?=[A-HJ-NPR-Z0-9]*\d)[A-HJ-NPR-Z0-9]{17}\b`, flags: "g",
  },
  {
    type: "ADDRESS", label: "Street address", severity: "HIGH", hipaa: 2, normalize: "text",
    source: String.raw`\b\d{1,5}\s+[A-Z][A-Za-z]{1,30}(?:\s+[A-Z][A-Za-z]{1,30})?\s+(?:St|Street|Ave|Avenue|Rd|Road|Blvd|Boulevard|Ln|Lane|Dr|Drive|Way|Ct|Court|Pl|Place|Ter|Terrace|Hwy|Highway|Pkwy|Parkway)\b\.?`, flags: "gi",
  },
  {
    type: "ADDRESS", label: "Street address", severity: "HIGH", hipaa: 2, normalize: "text",
    source: String.raw`\b(?:rural\s+route|r\.?\s*r\.?|hc)\s+\d{1,6},?\s+box\s+\d{1,6}\b|\b(?:p\.?\s*o\.?\s+box|post\s+office\s+box)\s+\d{1,6}\b`, flags: "gi",
  },
  {
    type: "NAME", label: "Name", severity: "HIGH", hipaa: 1, normalize: "name",
    source: String.raw`\b(?:Mr|Mrs|Ms|Miss|Dr|Prof|Rev|[Pp]atient|[Ee]mployee|[Cc]lient|[Rr]esident|[Cc]itizen)\.?\s+[A-Z][a-z]{1,30}(?:\s+[A-Z][a-z'-]{1,30})?\b`, flags: "g",
    reject: (m) => NOT_A_NAME.has(firstNameWord(m)),
  },
  {
    type: "IP", label: "IP address", severity: "MEDIUM", hipaa: 15, normalize: "text",
    source: String.raw`(?<![\w.])(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)(?!\w|\.\d)`, flags: "g",
  },
  {
    type: "DATE", label: "Date", severity: "MEDIUM", hipaa: 3, normalize: "text",
    source: String.raw`\b(?:January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)\.?\s+\d{1,2}(?:st|nd|rd|th)?(?:,?\s+\d{4})?\b`, flags: "gi",
  },
  {
    type: "DATE", label: "Date", severity: "MEDIUM", hipaa: 3, normalize: "digits",
    source: String.raw`(?<![\w/.-])(?:\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}[\/\-.]\d{1,2}[\/\-.]\d{1,2})(?![\w/-])`, flags: "g",
  },
  {
    type: "LONG_NUMBER", label: "Long number", severity: "HIGH", hipaa: 18, normalize: "digits",
    source: String.raw`(?<![\w-])\d{10,}(?![\w-])`, flags: "g",
  },
  {
    // A bare five digit number is usually not a ZIP code. Require a state
    // abbreviation or the word ZIP in front so step counts and budgets survive.
    type: "ZIP", label: "ZIP code", severity: "MEDIUM", hipaa: 2, normalize: "digits",
    source: String.raw`\b(?:[A-Z]{2}|[Zz][Ii][Pp](?:\s*[Cc][Oo][Dd][Ee])?)[\s,:]+\d{5}(?:-\d{4})?(?![\w-])`, flags: "g",
  },
];

/** HIPAA identifier types that have at least one text pattern above. */
export const HIPAA_TYPES_COVERED: number[] = Array.from(
  new Set(RULES.map((r) => r.hipaa).filter((n): n is number => typeof n === "number")),
).sort((a, b) => a - b);

/**
 * General health vocabulary. Flagged for awareness only. These words are not
 * identifiers and are left in place so the clinical question stays useful.
 */
export const HEALTH_TERMS = [
  "a1c", "blood pressure", "cancer", "cardiac", "cholesterol", "chronic",
  "diabetes", "diagnosis", "hepatitis", "hiv", "hypertension", "insulin",
  "opioid", "prescription", "psychiatric", "symptoms", "treatment plan",
];
