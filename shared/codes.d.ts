export function parseCodes(
  input: string,
  csv?: boolean,
): { codes: string[]; invalid: number[]; duplicates: number };
