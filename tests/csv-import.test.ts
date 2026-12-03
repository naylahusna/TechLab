import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseImportCsv, previewCsvRows } from '../src/features/imports/csv';
import { labCsvHeaders, parseLabRow } from '../src/features/assistant/lab-csv';
import { parsePractitionerRow, practitionerCsvHeaders } from '../src/features/practicum/practitioner-csv';
import {
  asprakCsvHeaders,
  courseAsprakCsvHeaders,
  parseAsprakRow,
  parseCourseAsprakRow,
  resolveClassByName,
} from '../src/features/admin/asprak-csv';
import { normalizeLabName } from '../src/features/assistant/lab-location-policy';

const header = labCsvHeaders.join(',');
const row = 'Lab B,"Gedung E, FSM",2,-7,110,100,';

test('CSV preview repairs incomplete rows and keeps skipped rows out of the duplicate check', () => {
  const rows = parseImportCsv('\uFEFF' + header + '\r\n' + row + '\r\nLab C,E,,,-110,100,\r\n' + row, labCsvHeaders);
  const preview = () => previewCsvRows(rows, parseLabRow, (lab) => normalizeLabName(lab.name));
  assert.deepEqual(rows.map((item) => item.line), [2, 3, 4]);
  assert.equal(preview()[0].value?.building, 'Gedung E, FSM');
  assert.match(preview()[1].error ?? '', /latitude/);
  assert.match(preview()[2].error ?? '', /Duplikat/);
  rows[0].selected = false;
  rows[1].values.latitude = '-7,1';
  assert.equal(preview()[1].value?.latitude, -7.1);
  assert.equal(preview()[2].error, undefined);
});

test('Praktikan has its own CSV header and retains leading zeros in NIM', () => {
  const rows = parseImportCsv('nim_praktikan\n001234\n001234', practitionerCsvHeaders);
  const preview = previewCsvRows(rows, parsePractitionerRow, (number) => number);
  assert.equal(preview[0].value, '001234');
  assert.match(preview[1].error ?? '', /Duplikat/);
  assert.throws(() => parseImportCsv(header + '\n' + row, practitionerCsvHeaders), /Header/);
});

test('CSV rejects an empty file, wrong or duplicate headers and malformed quoted data', () => {
  assert.throws(() => parseImportCsv('', labCsvHeaders), /kosong/);
  assert.throws(() => parseImportCsv(header, labCsvHeaders), /belum berisi/);
  assert.throws(() => parseImportCsv('name,name\nB,B', labCsvHeaders), /Header/);
  assert.throws(() => parseImportCsv(header + '\n"Lab B', labCsvHeaders), /belum ditutup/);
  assert.throws(() => parseLabRow({ name: 'Lab B', building: 'E', latitude: '0x10', longitude: '83', radiusMeters: '100' }), /latitude/);
});

test('CSV supports semicolon-delimited Excel files and distinct Asprak header', () => {
  const semiHeader = labCsvHeaders.join(';');
  const semiRow = 'Lab Excel;Gedung E FSM;2;-7,0482;110,4407;100;6P4GXC2R+P82';
  const rows = parseImportCsv(semiHeader + '\r\n' + semiRow, labCsvHeaders);
  const preview = previewCsvRows(rows, parseLabRow, (lab) => normalizeLabName(lab.name));
  assert.equal(preview[0].value?.name, 'Lab Excel');
  assert.equal(preview[0].value?.latitude, -7.0482);
  assert.equal(preview[0].value?.longitude, 110.4407);

  const asprakRows = parseImportCsv(
    'nim_asprak,email\r\nAS-001,asprak1@techlab.test\r\nAS-002,\r\nAS-003,bukan-email',
    asprakCsvHeaders,
  );
  const asprakPreview = previewCsvRows(
    asprakRows,
    parseAsprakRow,
    (entry) => entry.email || entry.number,
  );
  assert.deepEqual(asprakPreview[0].value, { number: 'AS-001', email: 'asprak1@techlab.test' });
  assert.deepEqual(asprakPreview[1].value, { number: 'AS-002', email: '' });
  assert.match(asprakPreview[2].error ?? '', /email/i);
  assert.throws(() => parseImportCsv('nim_praktikan\n240101001', asprakCsvHeaders), /Header/);

  const courseAsprakRows = parseImportCsv(
    'nama,nim_asprak,email,kelas\r\nBudi Santoso,24060124120001,budi@techlab.test,A-1\r\nSiti Rahma,24060124120002,siti@techlab.test,Informatika A-2',
    courseAsprakCsvHeaders,
  );
  const coursePreview = previewCsvRows(
    courseAsprakRows,
    parseCourseAsprakRow,
    (entry) => `${entry.email || entry.number}:${entry.className.toLowerCase()}`,
  );
  assert.deepEqual(coursePreview[0].value, {
    name: 'Budi Santoso',
    number: '24060124120001',
    email: 'budi@techlab.test',
    className: 'A-1',
  });
  const classList = [
    { id: 'cls-1', className: 'Informatika A-1' },
    { id: 'cls-2', className: 'Informatika A-2' },
  ];
  assert.equal(resolveClassByName(classList, 'A-1').id, 'cls-1');
  assert.equal(resolveClassByName(classList, 'informatika a-2').id, 'cls-2');
  assert.throws(() => resolveClassByName(classList, 'A-9'), /tidak ditemukan/);
});
