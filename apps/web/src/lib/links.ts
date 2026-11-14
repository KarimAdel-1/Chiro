/**
 * Links from screens still on sample data (dashboard, interviews, reports) into the real
 * Candidates list. Sample IDs aren't real records, so they search by name or role title instead
 * of opening a profile that doesn't exist (spec 04 Req 12.5).
 */
export function candidateSearch(base: string, term: string): string {
  return `${base}/candidates?q=${encodeURIComponent(term)}`;
}
