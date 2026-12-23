// Only formatting characters printed on labels may be removed.
export function normalizeImei(value) {
  return String(value ?? '').trim().replace(/[ \t.\u00a0\u2010-\u2013-]/g, '');
}

export function validImei(value) {
  const digits = normalizeImei(value);
  if (!/^\d{15}$/.test(digits) || /^0{15}$/.test(digits)) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    const digit = Number(digits[i]) * (i % 2 ? 2 : 1);
    sum += digit > 9 ? digit - 9 : digit;
  }
  return sum % 10 === 0;
}

export function extractCandidates(text) {
  const found = [];
  // Splitting at labels preserves SIM-slot labels even on one line.
  const sections = String(text).split(/\bIMEI(?:[ \t]*[-:#]?[ \t]*([12])\b)?[ \t]*[:#]?/gi);
  for (let i = 0; i < sections.length; i += 2) {
    const slot = Number(sections[i - 1]) || null;
    for (const line of sections[i].split(/[\r\n]+/)) {
      for (const match of line.matchAll(/[0-9]+(?:[ \t.\u00a0\u2010-\u2013-]+[0-9]+)*/g)) {
        const value = normalizeImei(match[0]);
        if (!validImei(value)) continue;
        const before = line[match.index - 1] || '';
        const after = line[match.index + match[0].length] || '';
        if (/[a-z\d]/i.test(before) || /[a-z\d]/i.test(after)) continue;
        if (!found.some(item => item.value === value && item.slot === slot)) found.push({ value, slot });
      }
    }
  }
  return found;
}

export function confirmImeis(first, second) {
  const imei1 = normalizeImei(first);
  const imei2 = normalizeImei(second);
  if (!imei1 && !imei2) throw new Error('Enter an IMEI to continue.');
  for (const [index, value] of [imei1, imei2].entries()) {
    if (value && !validImei(value)) throw new Error(`Check IMEI ${index + 1}. Enter all 15 digits and verify the checksum.`);
  }
  if (imei1 && imei1 === imei2) throw new Error('Both slots contain the same IMEI. Check the label.');
  return { imei1: imei1 || null, imei2: imei2 || null };
}
