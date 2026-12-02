export const asprakCsvHeaders = ['nim_asprak', 'email'] as const;

export type AsprakCsvEntry = {
  number: string;
  email: string;
};

export function parseAsprakRow(values: Record<string, string>): AsprakCsvEntry {
  const number = values.nim_asprak?.trim() ?? '';
  if (!/^[A-Za-z0-9.-]{1,32}$/.test(number)) {
    throw new Error('Isi NIM Asprak yang valid (1–32 huruf, angka, titik, atau tanda hubung).');
  }
  const email = values.email?.trim().toLowerCase() ?? '';
  if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error('Format email Asprak tidak valid.');
  }
  return { number, email };
}
