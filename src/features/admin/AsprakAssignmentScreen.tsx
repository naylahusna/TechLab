import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { AppPage } from '../../components/AppPage';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { NoticeModal } from '../../components/NoticeModal';
import { Text } from '../../components/Text';
import { colors, radius, spacing } from '../../theme/tokens';
import { FormField } from '../auth/AuthForm';
import type { UserProfile } from '../auth/model';
import { CsvImport } from '../imports/CsvImport';
import { usePracticumClass } from '../practicum/hooks';
import { initialsFor } from '../practicum/profile-view';
import { asprakCsvHeaders, parseAsprakRow } from './asprak-csv';
import {
  assignActiveAsprak,
  changeUserRole,
  resolveActiveAsprakByNumber,
  watchUsers,
} from './users';

export function AsprakAssignmentScreen({ classId }: { classId: string }) {
  const router = useRouter();
  const { item, status, error, reload, retrySync } = usePracticumClass(classId);
  const [activeAssistants, setActiveAssistants] = useState<UserProfile[]>([]);
  const [directoryError, setDirectoryError] = useState('');
  const [number, setNumber] = useState('');
  const [selectedAssistantId, setSelectedAssistantId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [pendingRevoke, setPendingRevoke] = useState<UserProfile | null>(null);

  useEffect(
    () =>
      watchUsers(
        (nextUsers) => {
          setActiveAssistants(nextUsers.filter((user) => user.role === 'asisten'));
          setDirectoryError('');
        },
        (cause) => setDirectoryError(cause.message),
      ),
    [],
  );

  const assistantById = useMemo(
    () => new Map(activeAssistants.map((user) => [user.uid, user])),
    [activeAssistants],
  );

  const matchingAssistants = useMemo(() => {
    const term = number.trim().toLocaleLowerCase('id');
    if (!term) return [];
    const assignedSet = new Set(item?.assistantIds ?? []);
    return activeAssistants
      .filter(
        (user) =>
          !assignedSet.has(user.uid) &&
          (user.number.toLocaleLowerCase('id').startsWith(term) ||
            user.name.toLocaleLowerCase('id').includes(term)),
      )
      .slice(0, 8);
  }, [number, activeAssistants, item?.assistantIds]);

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace(`/kelas/${classId}`);
  }

  async function assignByNumber(nim: string): Promise<string> {
    const user = await resolveActiveAsprakByNumber(nim);
    await assignActiveAsprak(user.uid, classId);
    await reload();
    return `${user.name} (${user.number}) berhasil ditugaskan ke kelas ini.`;
  }

  async function assignOne() {
    if (busy || importBusy) return;
    setBusy(true);
    setSuccessMessage('');
    try {
      const message = await assignByNumber(parseAsprakRow({ nim_asprak: number }));
      setSuccessMessage(message);
      setNumber('');
      setSelectedAssistantId(null);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : 'Penugasan gagal disimpan.';
      const isConflict = message.toLowerCase().includes('praktikan');
      setNotice({
        title: isConflict ? 'Tidak Dapat Ditugaskan' : 'Penugasan Gagal',
        message,
      });
    } finally {
      setBusy(false);
    }
  }

  async function confirmRevoke() {
    if (!pendingRevoke || busy || importBusy) return;
    const target = pendingRevoke;
    setBusy(true);
    setPendingRevoke(null);
    setSuccessMessage('');
    try {
      const nextRole = await changeUserRole({
        user: target,
        nextRole: 'asprak_dicabut',
        classId,
      });
      await reload();
      setSuccessMessage(
        nextRole === 'asprak_dicabut'
          ? `Penugasan terakhir ${target.name} dan akses Asprak-nya sudah dicabut.`
          : `Penugasan ${target.name} pada kelas ini sudah dicabut.`,
      );
    } catch (cause) {
      setNotice({
        title: 'Gagal Mencabut Penugasan',
        message: cause instanceof Error ? cause.message : 'Pencabutan gagal diproses.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppPage
      title="Kelola Asprak"
      subtitle={item ? `${item.courseName} · ${item.className}` : 'Penugasan Asprak kelas.'}
      onBack={goBack}
    >
      {status === 'loading' && (
        <View style={styles.card}>
          <Text style={styles.muted}>Memuat data kelas…</Text>
        </View>
      )}

      {status === 'error' && (
        <View style={[styles.card, styles.errorCard]}>
          <Text accessibilityRole="alert" style={styles.errorText}>
            {error ?? 'Data kelas gagal dimuat.'}
          </Text>
          <ActionButton title="Coba lagi" secondary onPress={retrySync} />
        </View>
      )}

      {status === 'missing' && (
        <View style={styles.card}>
          <Text style={styles.muted}>Kelas tidak ditemukan atau sudah tidak tersedia.</Text>
        </View>
      )}

      {item && (
        <View style={styles.card}>
          <View style={styles.sectionHeader}>
            <Text style={styles.cardTitle}>Asprak Terdaftar</Text>
            <View style={styles.countPill}>
              <Text style={styles.countText}>{item.assistantIds.length} orang</Text>
            </View>
          </View>

          {item.assistantIds.length === 0 ? (
            <Text style={styles.muted}>
              Belum ada Asprak yang ditugaskan di kelas ini. Tambahkan melalui pencarian NIM atau
              impor CSV di bawah.
            </Text>
          ) : (
            <View style={styles.list}>
              {item.assistantIds.map((uid) => {
                const profile = assistantById.get(uid);
                const displayName = profile?.name ?? 'Akun Asprak';
                const displayNumber = profile?.number ?? uid;
                return (
                  <View key={uid} style={styles.asprakRow}>
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{initialsFor(displayName)}</Text>
                    </View>
                    <View style={styles.asprakInfo}>
                      <Text style={styles.asprakName}>{displayName}</Text>
                      <Text style={styles.asprakMeta}>{displayNumber}</Text>
                    </View>
                    {!item.archivedAt && profile && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Cabut ${displayName}`}
                        disabled={busy || importBusy}
                        onPress={() => setPendingRevoke(profile)}
                        style={({ pressed }) => [
                          styles.revokeButton,
                          (busy || importBusy) && styles.disabled,
                          pressed && !busy && styles.pressed,
                        ]}
                      >
                        <Text style={styles.revokeButtonText}>Cabut</Text>
                      </Pressable>
                    )}
                  </View>
                );
              })}
            </View>
          )}
          {!!directoryError && (
            <Text style={styles.muted}>Sebagian nama Asprak belum termuat. {directoryError}</Text>
          )}
        </View>
      )}

      {item?.archivedAt && (
        <View style={[styles.card, styles.warningCard]}>
          <Text style={styles.warningTitle}>Kelas diarsipkan</Text>
          <Text style={styles.muted}>Penugasan Asprak tidak dapat diubah untuk kelas ini.</Text>
        </View>
      )}

      {item && !item.archivedAt && !item.labId && (
        <View style={[styles.card, styles.warningCard]}>
          <Text style={styles.warningTitle}>Lab roster belum ditetapkan</Text>
          <Text style={styles.muted}>
            Tetapkan lab roster kelas terlebih dahulu di menu Kelola Peserta sebelum menugaskan
            Asprak.
          </Text>
          <ActionButton
            title="Buka Kelola Peserta"
            secondary
            onPress={() => router.push(`/kelas/${classId}/peserta`)}
          />
        </View>
      )}

      {item?.labId && !item.archivedAt && (
        <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Tugaskan Asprak (Satuan)</Text>
            <Text style={styles.muted}>
              Cari berdasarkan NIM atau nama akun Asprak aktif yang sudah disetujui Aslab.
            </Text>
            <FormField
              label="Cari NIM atau nama Asprak"
              value={number}
              onChangeText={(value) => {
                setNumber(value);
                setSelectedAssistantId(null);
              }}
              editable={!busy && !importBusy}
            />
            {!!number.trim() && (
              <View style={styles.searchResults}>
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
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.avatar}>
                      <Text style={styles.avatarText}>{initialsFor(user.name)}</Text>
                    </View>
                    <View style={styles.asprakInfo}>
                      <Text style={styles.asprakName}>{user.name}</Text>
                      <Text style={styles.asprakMeta}>{user.number}</Text>
                    </View>
                    {selectedAssistantId === user.uid && (
                      <Text style={styles.selectedMark}>Dipilih</Text>
                    )}
                  </Pressable>
                ))}
              </View>
            )}
            <ActionButton
              title={
                busy
                  ? 'Menugaskan…'
                  : selectedAssistantId
                    ? 'Tugaskan Asprak Terpilih'
                    : 'Tugaskan Asprak'
              }
              disabled={busy || importBusy || !number.trim()}
              busy={busy}
              onPress={() => void assignOne()}
            />
            {!!successMessage && (
              <View accessibilityLiveRegion="polite" style={styles.successBanner}>
                <Text style={styles.successText}>{successMessage}</Text>
              </View>
            )}
          </View>

          <View style={styles.card}>
            <CsvImport
              title="Unggah Asprak (CSV)"
              filename="template-asprak-techlab.csv"
              headers={asprakCsvHeaders}
              validate={parseAsprakRow}
              identity={(value) => value}
              onBusyChange={setImportBusy}
              check={async (nim) => {
                const user = await resolveActiveAsprakByNumber(nim);
                return `${user.name} · ${user.number}`;
              }}
              save={async (nim) => {
                if (busy) throw new Error('Tunggu penugasan satuan selesai.');
                return assignByNumber(nim);
              }}
            />
          </View>
        </>
      )}

      <ConfirmationModal
        visible={pendingRevoke !== null}
        eyebrow="KONFIRMASI PENCABUTAN"
        title="Cabut penugasan Asprak?"
        description={
          pendingRevoke
            ? `${pendingRevoke.name} (${pendingRevoke.number}) akan dicabut dari kelas ${item?.className ?? ''}. Jika ini penugasan terakhirnya, akses Asprak akun tersebut otomatis dicabut.`
            : ''
        }
        confirmLabel={busy ? 'Mencabut…' : 'Cabut Penugasan'}
        confirmDanger
        busy={busy}
        onConfirm={() => void confirmRevoke()}
        onCancel={() => setPendingRevoke(null)}
      />

      <NoticeModal
        visible={notice !== null}
        eyebrow="PENUGASAN ASPRAK"
        title={notice?.title ?? 'Perhatian'}
        message={notice?.message ?? ''}
        tone="danger"
        onClose={() => setNotice(null)}
      />
    </AppPage>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.white,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 18,
    gap: 12,
  },
  errorCard: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  warningCard: {
    backgroundColor: '#FFF9F2',
    borderColor: '#F5D8B8',
  },
  warningTitle: {
    color: '#8C4310',
    fontSize: 15,
    fontWeight: '800',
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  cardTitle: {
    color: colors.navy,
    fontSize: 17,
    fontWeight: '800',
  },
  countPill: {
    backgroundColor: colors.paleBlue,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  countText: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '800',
  },
  muted: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 20,
  },
  list: { gap: 10 },
  asprakRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 14,
    backgroundColor: colors.paleBlue,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: colors.blue,
    fontSize: 14,
    fontWeight: '800',
  },
  asprakInfo: { flex: 1, gap: 2 },
  asprakName: {
    color: colors.navy,
    fontSize: 15,
    fontWeight: '700',
  },
  asprakMeta: {
    color: colors.muted,
    fontSize: 12,
  },
  revokeButton: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#F5C2C2',
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  revokeButtonText: {
    color: colors.danger,
    fontSize: 12,
    fontWeight: '800',
  },
  searchResults: { gap: 8 },
  searchLabel: {
    color: colors.muted,
    fontSize: 12,
    fontWeight: '700',
  },
  searchResult: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    padding: 10,
  },
  searchResultSelected: {
    borderColor: colors.blue,
    backgroundColor: colors.paleBlue,
  },
  selectedMark: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '800',
  },
  successBanner: {
    backgroundColor: '#F0F9F1',
    borderWidth: 1,
    borderColor: '#CBE6CE',
    borderRadius: 12,
    padding: 12,
  },
  successText: {
    color: colors.success,
    fontSize: 13,
    fontWeight: '700',
  },
  errorText: {
    color: colors.danger,
    fontSize: 13,
    lineHeight: 20,
  },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.78 },
});
