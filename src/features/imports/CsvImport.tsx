import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { colors, radius, spacing } from '../../theme/tokens';
import { FormField } from '../auth/AuthForm';
import { parseImportCsv, previewCsvRows, type CsvRow } from './csv';
import { chooseCsv, exportCsv } from './files';

export function CsvImport<T>({
  title,
  filename,
  headers,
  sampleRow,
  validate,
  identity,
  save,
  check,
  onBusyChange,
}: {
  title: string;
  filename: string;
  headers: readonly string[];
  sampleRow?: readonly string[];
  validate: (values: CsvRow['values']) => T;
  identity: (value: T) => string;
  save: (value: T) => Promise<string>;
  check?: (value: T) => Promise<string>;
  onBusyChange?: (busy: boolean) => void;
}) {
  const [rows, setRows] = useState<CsvRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<{ text: string; hasErrors: boolean } | null>(null);
  const [editingLine, setEditingLine] = useState<number | null>(null);
  const preview = previewCsvRows(rows, validate, identity);

  const stats = useMemo(() => {
    let valid = 0;
    let invalid = 0;
    let accepted = 0;
    let skipped = 0;
    let saved = 0;
    let savable = 0;
    for (const item of preview) {
      if (item.row.result?.ok) {
        saved += 1;
        valid += 1;
        accepted += 1;
        continue;
      }
      if (!item.row.selected) {
        skipped += 1;
      } else {
        accepted += 1;
      }
      const hasError = Boolean(item.error) || item.row.checked?.ok === false;
      const needsCheck = Boolean(check) && !hasError && item.row.checked?.ok !== true;
      if (hasError) invalid += 1;
      else if (!needsCheck) valid += 1;
      if (item.row.selected && !hasError && !needsCheck) savable += 1;
    }
    return { total: preview.length, valid, invalid, accepted, skipped, saved, savable };
  }, [preview, check]);

  async function run(operation: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    onBusyChange?.(true);
    setError('');
    try {
      await operation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Impor gagal. Coba lagi.');
    } finally {
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  async function verifyRows(targetRows: readonly CsvRow[], onlyLine?: number) {
    if (!check) return;
    const computed = previewCsvRows(targetRows, validate, identity);
    const updates = new Map<number, NonNullable<CsvRow['checked']>>();
    for (const item of computed) {
      if (onlyLine !== undefined && item.row.line !== onlyLine) continue;
      if (!item.row.selected || item.row.result?.ok || !('value' in item) || item.value === undefined) continue;
      let checked: NonNullable<CsvRow['checked']>;
      try {
        checked = { ok: true, message: await check(item.value) };
      } catch (cause) {
        checked = {
          ok: false,
          message: cause instanceof Error ? cause.message : 'Akun gagal diperiksa.',
        };
      }
      updates.set(item.row.line, checked);
      setRows((current) =>
        current.map((row) => (row.line === item.row.line ? { ...row, checked } : row)),
      );
    }
    return updates;
  }

  async function checkAccounts() {
    await verifyRows(rows);
  }

  async function saveSelected() {
    setEditingLine(null);
    let success = 0;
    let failed = 0;
    for (const item of preview) {
      if (!item.row.selected || item.row.result?.ok || !('value' in item) || item.value === undefined) continue;
      if (check && item.row.checked?.ok !== true) continue;
      let result: NonNullable<CsvRow['result']>;
      try {
        result = { ok: true, message: await save(item.value) };
        success++;
      } catch (cause) {
        result = {
          ok: false,
          message: cause instanceof Error ? cause.message : 'Gagal menyimpan. Coba lagi.',
        };
        failed++;
      }
      setRows((current) =>
        current.map((row) => (row.line === item.row.line ? { ...row, result } : row)),
      );
    }
    if (failed === 0) {
      setSummary({ text: `${success} baris berhasil disimpan.`, hasErrors: false });
    } else {
      setSummary({
        text: `${success} berhasil · ${failed} gagal. Perbaiki atau lewati baris gagal lalu coba simpan lagi.`,
        hasErrors: true,
      });
    }
  }

  function resetPreview() {
    if (busy) return;
    setRows([]);
    setEditingLine(null);
    setSummary(null);
    setError('');
  }

  return (
    <View style={styles.group}>
      <View style={styles.headerBlock}>
        <Text accessibilityRole="header" style={styles.title}>
          {title}
        </Text>
        <Text style={styles.helper}>
          Kolom CSV: {headers.join(', ')} (mendukung pemisah koma maupun titik koma Excel).
        </Text>
      </View>

      <View style={styles.topButtons}>
        <View style={styles.topButtonWrap}>
          <ActionButton
            title="Unduh template CSV"
            secondary
            disabled={busy}
            onPress={() =>
              void run(async () => {
                const message = await exportCsv(filename, headers, sampleRow);
                if (message) setSummary({ text: message, hasErrors: false });
              })
            }
          />
        </View>
        <View style={styles.topButtonWrap}>
          <ActionButton
            title={rows.length > 0 ? 'Ganti file CSV' : 'Pilih file CSV'}
            secondary
            disabled={busy}
            onPress={() =>
              void run(async () => {
                const text = await chooseCsv();
                if (text === undefined) return;
                setRows([]);
                setEditingLine(null);
                setSummary(null);
                const parsed = parseImportCsv(text, headers);
                setRows(parsed);
                if (check) {
                  await verifyRows(parsed);
                }
              })
            }
          />
        </View>
      </View>

      {!!error && (
        <View style={styles.errorBanner}>
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        </View>
      )}

      {rows.length > 0 && (
        <>
          <View style={styles.summaryBar}>
            <View style={styles.statPills}>
              <View style={styles.statPill}>
                <Text style={styles.statPillText}>Total {stats.total}</Text>
              </View>
              <View style={[styles.statPill, styles.statValid]}>
                <Text style={styles.statValidText}>Valid {stats.valid}</Text>
              </View>
              {stats.invalid > 0 && (
                <View style={[styles.statPill, styles.statInvalid]}>
                  <Text style={styles.statInvalidText}>Perlu cek {stats.invalid}</Text>
                </View>
              )}
              {stats.skipped > 0 && (
                <View style={styles.statPill}>
                  <Text style={styles.statPillText}>Dilewati {stats.skipped}</Text>
                </View>
              )}
            </View>
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={resetPreview}
              style={({ pressed }) => [styles.clearLink, pressed && styles.pressed]}
            >
              <Text style={styles.clearLinkText}>Bersihkan</Text>
            </Pressable>
          </View>

          <ScrollView
            style={styles.previewScroll}
            contentContainerStyle={styles.previewList}
            nestedScrollEnabled
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator
          >
            {preview.map(({ row, error: rowError }) => {
              const isSaved = Boolean(row.result?.ok);
              const isFailed = row.result?.ok === false || row.checked?.ok === false || Boolean(rowError);
              const needsCheck = Boolean(check) && !isFailed && row.checked?.ok !== true;
              const emptyKeys = headers.filter((key) => !(row.values[key] ?? '').trim());
              const statusBadge = isSaved
                ? { label: 'Tersimpan', bg: '#EAF7DE', text: colors.success }
                : !row.selected
                  ? { label: 'Dilewati', bg: colors.background, text: colors.muted }
                  : isFailed
                    ? { label: 'Perlu Diperbaiki', bg: '#FCE8E8', text: colors.danger }
                    : needsCheck
                      ? { label: 'Belum Diperiksa', bg: colors.peach, text: '#8C4310' }
                      : { label: 'Diterima', bg: colors.paleBlue, text: colors.blue };

              return (
                <View
                  style={[
                    styles.row,
                    !row.selected && styles.rowSkipped,
                    isSaved && styles.rowSaved,
                    isFailed && row.selected && !isSaved && styles.rowError,
                  ]}
                  key={row.line}
                >
                  <View style={styles.rowHeader}>
                    <Text style={styles.rowTitle}>Baris {row.line}</Text>
                    <View style={[styles.badge, { backgroundColor: statusBadge.bg }]}>
                      <Text style={[styles.badgeText, { color: statusBadge.text }]}>
                        {statusBadge.label}
                      </Text>
                    </View>
                  </View>

                  {editingLine === row.line ? (
                    <View style={styles.editorBox}>
                      {headers.map((key) => (
                        <FormField
                          key={key}
                          label={key}
                          value={row.values[key] ?? ''}
                          editable={!busy && !isSaved}
                          onChangeText={(value) =>
                            setRows((current) =>
                              current.map((item) =>
                                item.line === row.line
                                  ? {
                                      ...item,
                                      values: { ...item.values, [key]: value },
                                      result: undefined,
                                      checked: undefined,
                                    }
                                  : item,
                              ),
                            )
                          }
                        />
                      ))}
                    </View>
                  ) : (
                    <View style={styles.previewFields}>
                      <Text style={styles.valuePreview}>
                        {headers
                          .map((key) => (row.values[key] ? `${key}: ${row.values[key]}` : null))
                          .filter(Boolean)
                          .join(' · ') || 'Semua kolom masih kosong'}
                      </Text>
                      {emptyKeys.length > 0 && !isSaved && (
                        <Text style={styles.emptyHint}>
                          Kolom kosong: {emptyKeys.join(', ')}
                        </Text>
                      )}
                    </View>
                  )}

                  {!!rowError && <Text style={styles.error}>{rowError}</Text>}
                  {!!row.checked && !row.result && (
                    <Text style={row.checked.ok ? styles.okText : styles.error}>
                      {row.checked.message}
                    </Text>
                  )}
                  {!!row.result && (
                    <Text style={row.result.ok ? styles.okText : styles.error}>
                      {row.result.message}
                    </Text>
                  )}

                  {!isSaved && (
                    <View style={styles.rowActions}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => {
                          if (editingLine === row.line) {
                            setEditingLine(null);
                            if (check) void run(() => verifyRows(rows, row.line).then(() => undefined));
                          } else {
                            setEditingLine(row.line);
                          }
                        }}
                        style={({ pressed }) => [
                          styles.smallBtn,
                          styles.editBtn,
                          busy && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.editBtnText}>
                          {editingLine === row.line ? 'Selesai Edit' : 'Edit Baris'}
                        </Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy}
                        onPress={() => {
                          const nextRows = rows.map((item) =>
                            item.line === row.line
                              ? { ...item, selected: !item.selected, checked: undefined }
                              : item,
                          );
                          setRows(nextRows);
                          if (check && !row.selected) {
                            void run(() => verifyRows(nextRows, row.line).then(() => undefined));
                          }
                        }}
                        style={({ pressed }) => [
                          styles.smallBtn,
                          row.selected ? styles.denyBtn : styles.acceptBtn,
                          busy && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={row.selected ? styles.denyBtnText : styles.acceptBtnText}>
                          {row.selected ? 'Lewati (Deny)' : 'Terima (Accept)'}
                        </Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
          </ScrollView>

          <View style={styles.footerActions}>
            {check && (
              <ActionButton
                title="Periksa akun yang dipilih"
                secondary
                disabled={busy || stats.accepted === 0}
                onPress={() => void run(checkAccounts)}
              />
            )}
            <ActionButton
              title={
                busy
                  ? 'Memproses…'
                  : `Simpan baris valid yang dipilih (${stats.savable})`
              }
              disabled={busy || stats.savable === 0}
              onPress={() => void run(saveSelected)}
            />
          </View>
        </>
      )}

      {summary && (
        <View
          accessibilityLiveRegion="polite"
          style={[styles.summaryBanner, summary.hasErrors && styles.summaryBannerWarn]}
        >
          <Text style={summary.hasErrors ? styles.summaryWarnText : styles.okText}>
            {summary.text}
          </Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  group: { gap: 12 },
  headerBlock: { gap: 4 },
  title: { color: colors.navy, fontSize: 16, fontWeight: '800' },
  helper: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  topButtons: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  topButtonWrap: { flex: 1, minWidth: 140 },
  errorBanner: {
    borderRadius: 12,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    padding: 10,
  },
  summaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 4,
  },
  statPills: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, flex: 1 },
  statPill: {
    backgroundColor: colors.background,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  statPillText: { color: colors.navy, fontSize: 11, fontWeight: '700' },
  statValid: { backgroundColor: '#EAF7DE' },
  statValidText: { color: colors.success, fontSize: 11, fontWeight: '800' },
  statInvalid: { backgroundColor: '#FCE8E8' },
  statInvalidText: { color: colors.danger, fontSize: 11, fontWeight: '800' },
  clearLink: { paddingHorizontal: 8, paddingVertical: 4 },
  clearLinkText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  previewScroll: {
    maxHeight: 360,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
  },
  previewList: {
    padding: 10,
    gap: 10,
  },
  row: {
    gap: 8,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.white,
    padding: 12,
  },
  rowSkipped: { opacity: 0.72, backgroundColor: '#F8F9FB' },
  rowSaved: { borderColor: '#CBE6CE', backgroundColor: '#F7FCF7' },
  rowError: { borderColor: '#F5C2C2' },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  rowTitle: { color: colors.navy, fontSize: 14, fontWeight: '800' },
  badge: {
    borderRadius: radius.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  badgeText: { fontSize: 11, fontWeight: '800' },
  editorBox: { gap: 8 },
  previewFields: { gap: 4 },
  valuePreview: { color: colors.navy, fontSize: 13, lineHeight: 19 },
  emptyHint: { color: '#B45309', fontSize: 12, fontWeight: '600' },
  error: { color: colors.danger, fontSize: 12, lineHeight: 18, fontWeight: '600' },
  okText: { color: colors.success, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  rowActions: { flexDirection: 'row', gap: 8, marginTop: 2 },
  smallBtn: {
    flex: 1,
    minHeight: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  editBtn: {
    backgroundColor: colors.paleBlue,
    borderColor: '#C5D5FA',
  },
  editBtnText: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  denyBtn: {
    backgroundColor: colors.background,
    borderColor: colors.line,
  },
  denyBtnText: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  acceptBtn: {
    backgroundColor: colors.lime,
    borderColor: colors.lime,
  },
  acceptBtnText: { color: colors.navy, fontSize: 12, fontWeight: '800' },
  footerActions: { gap: 8 },
  summaryBanner: {
    borderRadius: 12,
    backgroundColor: '#F0F9F1',
    borderWidth: 1,
    borderColor: '#CBE6CE',
    padding: 12,
  },
  summaryBannerWarn: {
    backgroundColor: '#FFF9F2',
    borderColor: '#F5D8B8',
  },
  summaryWarnText: { color: '#8C4310', fontSize: 12, lineHeight: 18, fontWeight: '700' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.78 },
});
