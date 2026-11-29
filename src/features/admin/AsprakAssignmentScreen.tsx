import { useRouter } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { AppPage } from '../../components/AppPage';
import { Text } from '../../components/Text';
import { colors, radius, spacing } from '../../theme/tokens';
import { FormField } from '../auth/AuthForm';
import type { UserProfile } from '../auth/model';
import { CsvImport } from '../imports/CsvImport';
import { usePracticumClass } from '../practicum/hooks';
import { asprakCsvHeaders, parseAsprakRow } from './asprak-csv';
import { assignActiveAsprak, resolveActiveAsprakByNumber, watchUsers } from './users';

export function AsprakAssignmentScreen({ classId }: { classId: string }) {
  const router = useRouter();
  const { item, status, error, retrySync } = usePracticumClass(classId);
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [feedback, setFeedback] = useState<{ message: string; ok: boolean }>();
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | null>(null);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [directoryError, setDirectoryError] = useState('');

  useEffect(() => watchUsers((nextUsers) => {
    setUsers(nextUsers.filter((user) => user.role === 'asisten'));
    setDirectoryError('');
  }, (cause) => setDirectoryError(cause.message)), []);

  const assigned = useMemo(() => {
    const byId = new Map(users.map((user) => [user.uid, user]));
    return item?.assistantIds.map((uid) => byId.get(uid)).filter((user): user is UserProfile => !!user) ?? [];
  }, [item?.assistantIds, users]);
  const matchingAssistants = useMemo(() => {
    const term = number.trim().toLocaleLowerCase('id');
    if (!term) return [];
    return users
      .filter((user) => user.number.toLocaleLowerCase('id').startsWith(term))
      .slice(0, 8);
  }, [number, users]);

  async function assignByNumber(nim: string): Promise<string> {
    const user = await resolveActiveAsprakByNumber(nim);
    await assignActiveAsprak(user.uid, classId);
    return `${user.name} berhasil ditugaskan ke kelas ini.`;
  }

  async function assignOne() {
    if (busy || importBusy) return;
    setBusy(true);
    setFeedback(undefined);
    try {
      setFeedback({ ok: true, message: await assignByNumber(parseAsprakRow({ nim_asprak: number })) });
      setNumber('');
      setSelectedAssistantId(null);
    } catch (cause) {
      setFeedback({ ok: false, message: cause instanceof Error ? cause.message : 'Penugasan gagal disimpan.' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppPage
      title="Kelola Asprak"
      subtitle={item ? `${item.courseName} · ${item.className}` : 'Penugasan Asprak untuk kelas'}
      onBack={() => router.canGoBack() ? router.back() : router.replace(`/kelas/${classId}`)}
    >
      {status === 'loading' && <View style={styles.notice}><Text style={styles.body}>Memuat data kelas…</Text></View>}
      {status === 'error' && <View style={styles.notice}>
        <Text accessibilityRole="alert" style={styles.error}>{error ?? 'Data kelas gagal dimuat.'}</Text>
        <ActionButton title="Coba lagi" secondary onPress={retrySync} />
      </View>}
      {status === 'missing' && <View style={styles.notice}>
        <Text style={styles.body}>Kelas tidak ditemukan atau sudah tidak tersedia.</Text>
      </View>}
      {item && !item.archivedAt && <>
        {!item.labId ? (
          <View style={styles.notice}>
            <Text style={styles.noticeTitle}>Lab belum ditetapkan</Text>
            <Text style={styles.body}>Tetapkan lab roster di Kelola Peserta sebelum menugaskan Asprak.</Text>
          </View>
        ) : <>
          <View style={styles.card}>
            <View style={styles.cardHeading}>
              <View style={styles.headingCopy}>
                <Text style={styles.cardTitle}>Asprak kelas ini</Text>
                <Text style={styles.body}>Daftar asisten yang bertanggung jawab untuk praktikum.</Text>
              </View>
              <View style={styles.countBadge}><Text style={styles.countText}>{item.assistantIds.length}</Text></View>
            </View>
            {assigned.length ? assigned.map((user) => (
              <View key={user.uid} style={styles.personRow}>
                <View style={styles.avatar}><Text style={styles.avatarText}>{user.name.trim().charAt(0).toUpperCase()}</Text></View>
                <View style={styles.personCopy}>
                  <Text style={styles.personName}>{user.name}</Text>
                  <Text style={styles.personMeta}>NIM {user.number}</Text>
                </View>
                <Text style={styles.activeTag}>Aktif</Text>
              </View>
            )) : <Text style={styles.emptyText}>Belum ada Asprak yang ditugaskan.</Text>}
            {!!directoryError && <Text style={styles.muted}>Nama Asprak belum dapat dimuat. {directoryError}</Text>}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Tugaskan Asprak</Text>
            <Text style={styles.body}>Masukkan NIM Asprak yang sudah memiliki akun aktif.</Text>
            <FormField
              label="Cari NIM Asprak"
              value={number}
              onChangeText={(value) => {
                setNumber(value);
                setSelectedAssistantId(null);
              }}
              editable={!busy && !importBusy}
            />
            {!!number.trim() && <View style={styles.searchResults}>
              <Text style={styles.searchLabel}>
                {matchingAssistants.length ? 'Pilih Asprak yang cocok' : 'Asprak tidak ditemukan'}
              </Text>
              {matchingAssistants.map((user) => (
                <Pressable
                  key={user.uid}
                  accessibilityRole="button"
                  accessibilityState={{ selected: selectedAssistantId === user.uid }}
                  onPress={() => {
                    setNumber(user.number);
                    setSelectedAssistantId(user.uid);
                  }}
                  style={({ pressed }) => [
                    styles.searchResult,
                    selectedAssistantId === user.uid && styles.searchResultSelected,
                    pressed && styles.searchResultPressed,
                  ]}
                >
                  <View style={styles.avatar}><Text style={styles.avatarText}>{user.name.trim().charAt(0).toUpperCase()}</Text></View>
                  <View style={styles.personCopy}>
                    <Text style={styles.personName}>{user.name}</Text>
                    <Text style={styles.personMeta}>NIM {user.number}</Text>
                  </View>
                  {selectedAssistantId === user.uid && <Text style={styles.selectedMark}>Dipilih</Text>}
                </Pressable>
              ))}
              {matchingAssistants.length === 8 && <Text style={styles.muted}>Menampilkan 8 hasil teratas. Tambahkan angka untuk mempersempit pencarian.</Text>}
            </View>}
            <ActionButton
              title={busy ? 'Menyimpan…' : selectedAssistantId ? 'Tugaskan Asprak Terpilih' : 'Tugaskan Asprak'}
              disabled={busy || importBusy || !number.trim()}
              busy={busy}
              onPress={() => void assignOne()}
            />
            {feedback && <View style={[styles.feedback, feedback.ok ? styles.feedbackSuccess : styles.feedbackError]}>
              <Text style={feedback.ok ? styles.successText : styles.error}>{feedback.message}</Text>
            </View>}
          </View>

          <View style={styles.card}>
            <Text style={styles.cardTitle}>Impor beberapa Asprak</Text>
            <Text style={styles.body}>Unduh template CSV, isi satu NIM per baris, lalu periksa dan pilih baris yang akan disimpan.</Text>
            <CsvImport
              title="Impor Asprak dari CSV"
              filename="template-asprak-techlab.csv"
              headers={asprakCsvHeaders}
              validate={parseAsprakRow}
              identity={(value) => value}
              onBusyChange={setImportBusy}
              check={async (nim) => (await resolveActiveAsprakByNumber(nim)).name}
              save={async (nim) => {
                if (busy) throw new Error('Tunggu penugasan satuan selesai.');
                return assignByNumber(nim);
              }}
            />
          </View>
        </>}
      </>}
      {item?.archivedAt && <View style={styles.notice}>
        <Text style={styles.noticeTitle}>Kelas diarsipkan</Text>
        <Text style={styles.body}>Penugasan Asprak tidak dapat diubah untuk kelas ini.</Text>
      </View>}
    </AppPage>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderColor: colors.line,
    borderWidth: 1,
    borderRadius: radius.lg,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardHeading: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  headingCopy: { flex: 1, gap: spacing.xs },
  cardTitle: { color: colors.navy, fontSize: 17, fontWeight: '800' },
  body: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  countBadge: {
    minWidth: 36, height: 36, paddingHorizontal: spacing.sm, borderRadius: radius.pill,
    backgroundColor: colors.paleBlue, alignItems: 'center', justifyContent: 'center',
  },
  countText: { color: colors.navy, fontSize: 15, fontWeight: '800' },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.sm,
    borderTopWidth: 1, borderTopColor: colors.line },
  avatar: { width: 40, height: 40, borderRadius: 14, backgroundColor: colors.lavender, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: colors.navy, fontSize: 16, fontWeight: '800' },
  personCopy: { flex: 1, gap: 2 },
  personName: { color: colors.navy, fontSize: 14, fontWeight: '800' },
  personMeta: { color: colors.muted, fontSize: 12 },
  searchResults: { gap: spacing.xs, padding: spacing.sm, borderRadius: radius.md, backgroundColor: colors.background },
  searchLabel: { color: colors.muted, fontSize: 12, fontWeight: '700', paddingHorizontal: spacing.xs },
  searchResult: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: colors.white,
    borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: spacing.sm },
  searchResultSelected: { borderColor: colors.blue, backgroundColor: colors.paleBlue },
  searchResultPressed: { opacity: 0.72 },
  selectedMark: { color: colors.blue, fontSize: 12, fontWeight: '800' },
  activeTag: { color: colors.success, fontSize: 12, fontWeight: '800', backgroundColor: '#EAF4E6', paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill },
  emptyText: { color: colors.muted, backgroundColor: colors.background, padding: spacing.md, borderRadius: radius.md },
  notice: { backgroundColor: colors.paleBlue, borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm },
  noticeTitle: { color: colors.navy, fontSize: 15, fontWeight: '800' },
  muted: { color: colors.muted, fontSize: 12, lineHeight: 18 },
  feedback: { padding: spacing.md, borderRadius: radius.md },
  feedbackSuccess: { backgroundColor: '#EAF4E6' },
  feedbackError: { backgroundColor: '#FCE8E8' },
  successText: { color: colors.success, fontWeight: '700' },
  error: { color: colors.danger, fontWeight: '700' },
});
