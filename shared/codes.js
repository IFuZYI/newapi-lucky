export function parseCodes(input, csv = false) {
  const codes = new Set(),
    invalid = [];
  let duplicates = 0;
  input.split(/\r?\n/).forEach((line, i) => {
    let code = line.trim();
    if (!code) return;
    if (csv) {
      if (/^"(?:[^"]|"")*"$/.test(code)) code = code.slice(1, -1).replaceAll('""', '"').trim();
      else if (/[,";\t]/.test(code)) return invalid.push(i + 1);
      if (i === 0 && /^(code|兑换码)$/i.test(code)) return;
    }
    if (!code || code.length > 512 || /[\x00-\x1f\x7f]/.test(code)) invalid.push(i + 1);
    else if (codes.has(code)) duplicates++;
    else codes.add(code);
  });
  return { codes: [...codes], invalid, duplicates };
}
