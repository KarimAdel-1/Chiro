/**
 * Default workspace labels (stages, round types) are stored in English when a workspace is
 * created. They show in the UI language while unchanged; a label someone renamed shows as typed.
 */
type DefaultsTranslator = {
  has: (key: string) => boolean;
  (key: string): string;
};

export function defaultLabel(
  t: DefaultsTranslator,
  kind: "stage" | "round",
  label: string,
): string {
  const key = `${kind}.${label}`;
  return t.has(key) ? t(key) : label;
}
