export const asprakCsvHeaders = ['nim_asprak', 'email'] as const;
export const courseAsprakCsvHeaders = ['nama', 'nim_asprak', 'email', 'kelas'] as const;

export type AsprakCsvEntry = {
  number: string;
  email: string;
  name?: string;
};

export type CourseAsprakCsvEntry = {
  name: string;
  number: string;
  email: string;
  className: string;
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

export function parseCourseAsprakRow(values: Record<string, string>): CourseAsprakCsvEntry {
  const name = values.nama?.trim().replace(/\s+/g, ' ') ?? '';
  if (name.length < 2 || name.length > 100) {
    throw new Error('Isi nama Asprak (2–100 karakter).');
  }
  const base = parseAsprakRow(values);
  const className = values.kelas?.trim().replace(/\s+/g, ' ') ?? '';
  if (className.length < 1 || className.length > 100) {
    throw new Error('Isi nama kelas lab tujuan (contoh: Informatika A-1 atau A-1).');
  }
  return { name, number: base.number, email: base.email, className };
}

function normalizeClassToken(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toLocaleLowerCase('id');
}

export function resolveClassByName<T extends { id: string; className: string }>(
  classes: readonly T[],
  rawClassName: string,
): T {
  const needle = normalizeClassToken(rawClassName);
  if (!needle) throw new Error('Nama kelas wajib diisi.');
  const exact = classes.filter((item) => normalizeClassToken(item.className) === needle);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) {
    throw new Error(`Ada lebih dari satu kelas bernama "${rawClassName}".`);
  }
  const suffix = classes.filter((item) => {
    const normalized = normalizeClassToken(item.className);
    return normalized.endsWith(` ${needle}`) || normalized.endsWith(`-${needle}`);
  });
  if (suffix.length === 1) return suffix[0];
  if (suffix.length > 1) {
    throw new Error(
      `Nama kelas "${rawClassName}" cocok dengan beberapa kelas (${suffix.map((c) => c.className).join(', ')}). Tulis nama lengkap kelas.`,
    );
  }
  throw new Error(`Kelas "${rawClassName}" tidak ditemukan pada mata kuliah ini.`);
}
