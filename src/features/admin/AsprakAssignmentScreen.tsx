import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'expo-router';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../components/ActionButton';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { NoticeModal } from '../../components/NoticeModal';
import { Text } from '../../components/Text';
import { colors, radius, spacing } from '../../theme/tokens';
import { resolveCourseLabs } from '../assistant/lab-location-policy';
import {
  watchCourseLabSettings,
  watchLabLocations,
  type CourseLabSettings,
  type LabLocation,
} from '../assistant/lab-locations';
import { FormField } from '../auth/AuthForm';
import type { UserProfile } from '../auth/model';
import { CsvImport } from '../imports/CsvImport';
import { getPracticumRepository } from '../practicum/client';
import { PracticumHeader } from '../practicum/components/PracticumHeader';
import { usePracticumClass } from '../practicum/hooks';
import { initialsFor } from '../practicum/profile-view';
import type { PracticumClass } from '../practicum/types';
import { asprakCsvHeaders, parseAsprakRow } from './asprak-csv';
import {
  assignActiveAsprak,
  changeUserRole,
  moveActiveAsprak,
  resolveActiveAsprakByNumber,
  watchUsers,
} from './users';

function classGroupBase(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const stripped = cleaned.replace(/(?:[\s_-]+(?:lab|klp|kelompok)?\s*\d+|\(\d+\))$/i, '').trim();
  return stripped || cleaned;
}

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
  const [moveDraft, setMoveDraft] = useState<{
    assistant: UserProfile;
    sameClassPartners: PracticumClass[];
    otherClasses: PracticumClass[];
  } | null>(null);
  const [showOtherMoveOptions, setShowOtherMoveOptions] = useState(false);
  const [pendingMove, setPendingMove] = useState<{
    assistant: UserProfile;
    target: PracticumClass;
  } | null>(null);
  const [labs, setLabs] = useState<LabLocation[]>([]);
  const [courseSettings, setCourseSettings] = useState<CourseLabSettings | null>(null);

  const needsRosterLab = Boolean(item && !item.archivedAt && !item.labId);
  const courseName = item?.courseName ?? '';

  useEffect(() => {
    if (!needsRosterLab) return;
    return watchLabLocations(setLabs, (cause) =>
      setNotice({ title: 'Gagal Memuat Lab', message: cause.message }),
    );
  }, [needsRosterLab]);

  useEffect(() => {
    if (!needsRosterLab || !courseName) return;
    return watchCourseLabSettings(courseName, setCourseSettings, (cause) =>
      setNotice({ title: 'Gagal Memuat Pengaturan Lab', message: cause.message }),
    );
  }, [needsRosterLab, courseName]);

  const courseLabs = useMemo(() => {
    if (!needsRosterLab || !courseName) return [];
    const labIds = courseSettings?.courseName === courseName ? courseSettings.labIds : undefined;
    return resolveCourseLabs(labs, courseName, labIds);
  }, [needsRosterLab, courseName, labs, courseSettings]);

  async function chooseRosterLab(labId: string) {
    if (busy || importBusy) return;
    setBusy(true);
    setSuccessMessage('');
    try {
      await getPracticumRepository().setRosterLab(classId, labId);
      await reload();
      setSuccessMessage('Lab roster berhasil ditetapkan. Kamu bisa langsung menugaskan Asprak.');
    } catch (cause) {
      setNotice({
        title: 'Gagal Menetapkan Lab Roster',
        message: cause instanceof Error ? cause.message : 'Lab roster gagal disimpan.',
      });
    } finally {
      setBusy(false);
    }
  }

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

  async function prepareMove(assistant: UserProfile) {
    if (busy || importBusy || !item) return;
    setBusy(true);
    setSuccessMessage('');
    try {
      const available = await getPracticumRepository().listClassesForAslab([item.courseName]);
      const targets = available.filter(
        (candidate) =>
          candidate.id !== classId &&
          !candidate.archivedAt &&
          !candidate.assistantIds.includes(assistant.uid),
      );
      if (!targets.length) {
        throw new Error('Belum ada kelas tujuan aktif lain pada mata kuliah ini untuk memindahkan Asprak.');
      }
      const currentBase = classGroupBase(item.className);
      const sameClassPartners = targets.filter(
        (candidate) => classGroupBase(candidate.className) === currentBase,
      );
      const partnerIds = new Set(sameClassPartners.map((candidate) => candidate.id));
      const otherClasses = targets.filter((candidate) => !partnerIds.has(candidate.id));
      setShowOtherMoveOptions(sameClassPartners.length === 0);
      setMoveDraft({ assistant, sameClassPartners, otherClasses });
    } catch (cause) {
      setNotice({
        title: 'Belum Bisa Dipindahkan',
        message: cause instanceof Error ? cause.message : 'Gagal memuat daftar kelas tujuan.',
      });
    } finally {
      setBusy(false);
    }
  }

  async function confirmMove() {
    if (!pendingMove || busy || importBusy) return;
    const { assistant, target } = pendingMove;
    setBusy(true);
    setPendingMove(null);
    setSuccessMessage('');
    try {
      await moveActiveAsprak(assistant.uid, classId, target.id);
      await reload();
      setSuccessMessage(
        `${assistant.name} dipindahkan ke ${target.className}. Jadwal kelas tetap di masing-masing kelas.`,
      );
    } catch (cause) {
      setNotice({
        title: 'Gagal Memindahkan Asprak',
        message: cause instanceof Error ? cause.message : 'Perpindahan Asprak gagal diproses.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.screen}>
      <PracticumHeader
        eyebrow="Aslab"
        title="Kelola Asprak"
        subtitle={item ? `${item.courseName} · ${item.className}` : 'Penugasan Asprak kelas.'}
        onBack={goBack}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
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
                      <View style={styles.rowActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Pindah ${displayName}`}
                          disabled={busy || importBusy}
                          onPress={() => void prepareMove(profile)}
                          style={({ pressed }) => [
                            styles.moveButton,
                            (busy || importBusy) && styles.disabled,
                            pressed && !busy && styles.pressed,
                          ]}
                        >
                          <Text style={styles.moveButtonText}>Pindah</Text>
                        </Pressable>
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
                      </View>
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
          <Text style={styles.warningTitle}>Tetapkan Lab Roster</Text>
          <Text style={styles.muted}>
            {courseLabs.length > 0
              ? 'Pilih lab roster untuk kelas ini agar kamu bisa langsung menugaskan Asprak.'
              : 'Belum ada lab yang tertaut ke mata kuliah ini. Tautkan lab terlebih dahulu di tab Lab.'}
          </Text>
          {courseLabs.length > 0 ? (
            courseLabs.map((lab) => (
              <ActionButton
                key={lab.id}
                title={`Gunakan ${lab.name}`}
                secondary
                disabled={busy || importBusy}
                onPress={() => void chooseRosterLab(lab.id)}
              />
            ))
          ) : (
            <ActionButton
              title="Buka Tab Lab"
              secondary
              onPress={() => router.push('/lokasi')}
            />
          )}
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
              sampleRow={['AS-001']}
              validate={parseAsprakRow}
              identity={(value) => value}
              onBusyChange={setImportBusy}
              check={async (nim) => {
                const user = await resolveActiveAsprakByNumber(nim);
                if (item.studentIds.includes(user.uid)) {
                  throw new Error(`${user.name} sudah terdaftar sebagai Praktikan di kelas ini.`);
                }
                if (item.assistantIds.includes(user.uid)) {
                  return `${user.name} · ${user.number} (sudah bertugas di kelas ini)`;
                }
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

      </ScrollView>

      <Modal
        visible={moveDraft !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMoveDraft(null)}
      >
        <View style={styles.moveBackdrop}>
          <View style={styles.moveSheet}>
            <Text style={styles.moveEyebrow}>PINDAH LAB ASPRAK</Text>
            <Text style={styles.moveTitle}>{moveDraft?.assistant.name ?? 'Asprak'}</Text>
            <Text style={styles.moveSubtitle}>
              {moveDraft?.assistant.number ?? ''} · Dari {item?.className ?? 'kelas ini'}
              {item?.courseName ? ` (${item.courseName})` : ''}
            </Text>

            <ScrollView
              style={styles.moveScroll}
              contentContainerStyle={styles.moveScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.moveGroup}>
                <Text style={styles.moveSectionLabel}>1. KELAS SAMA, BEDA KELOMPOK LAB</Text>
                {moveDraft && moveDraft.sameClassPartners.length > 0 ? (
                  moveDraft.sameClassPartners.map((target) => (
                    <Pressable
                      key={target.id}
                      accessibilityRole="button"
                      onPress={() => {
                        setPendingMove({ assistant: moveDraft.assistant, target });
                        setMoveDraft(null);
                      }}
                      style={({ pressed }) => [styles.moveOptionPrimary, pressed && styles.pressed]}
                    >
                      <View style={styles.asprakInfo}>
                        <View style={styles.moveOptionHeader}>
                          <Text style={styles.moveOptionPrimaryTitle}>{target.className}</Text>
                          <View style={styles.recommendBadge}>
                            <Text style={styles.recommendBadgeText}>Rekomendasi</Text>
                          </View>
                        </View>
                        <Text style={styles.asprakMeta}>
                          {target.assistantIds.length} Asprak · {target.studentIds.length} Praktikan
                        </Text>
                      </View>
                      <Text style={styles.moveArrow}>›</Text>
                    </Pressable>
                  ))
                ) : (
                  <View style={styles.moveEmptyBox}>
                    <Text style={styles.moveEmptyText}>
                      Belum ada pasangan kelompok lab lain pada kelas ini. Gunakan Opsi Lain di bawah.
                    </Text>
                  </View>
                )}
              </View>

              <View style={styles.moveGroup}>
                <Text style={styles.moveSectionLabel}>2. OPSI LAIN (KELAS BERBEDA)</Text>
                {moveDraft && moveDraft.otherClasses.length > 0 ? (
                  <>
                    <Pressable
                      accessibilityRole="button"
                      onPress={() => setShowOtherMoveOptions((open) => !open)}
                      style={({ pressed }) => [styles.otherToggleBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.otherToggleText}>
                        {showOtherMoveOptions
                          ? `Sembunyikan kelas lain (${moveDraft.otherClasses.length})`
                          : `Pilih kelas lain jika tetap bentrok (${moveDraft.otherClasses.length})`}
                      </Text>
                      <Text style={styles.otherToggleChevron}>{showOtherMoveOptions ? '▴' : '▾'}</Text>
                    </Pressable>

                    {showOtherMoveOptions &&
                      moveDraft.otherClasses.map((target) => (
                        <Pressable
                          key={target.id}
                          accessibilityRole="button"
                          onPress={() => {
                            setPendingMove({ assistant: moveDraft.assistant, target });
                            setMoveDraft(null);
                          }}
                          style={({ pressed }) => [styles.moveOptionSecondary, pressed && styles.pressed]}
                        >
                          <View style={styles.asprakInfo}>
                            <Text style={styles.asprakName}>{target.className}</Text>
                            <Text style={styles.asprakMeta}>
                              {target.assistantIds.length} Asprak · {target.studentIds.length} Praktikan
                            </Text>
                          </View>
                          <Text style={styles.moveArrow}>›</Text>
                        </Pressable>
                      ))}
                  </>
                ) : (
                  <View style={styles.moveEmptyBox}>
                    <Text style={styles.moveEmptyText}>
                      Tidak ada kelas lain pada mata kuliah ini.
                    </Text>
                  </View>
                )}
              </View>
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              onPress={() => setMoveDraft(null)}
              style={({ pressed }) => [styles.moveCancelBtn, pressed && styles.pressed]}
            >
              <Text style={styles.moveCancelText}>Batal Pindah</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <ConfirmationModal
        visible={pendingMove !== null}
        eyebrow="KONFIRMASI PERPINDAHAN"
        title="Pindahkan Asprak?"
        description={
          pendingMove
            ? `${pendingMove.assistant.name} (${pendingMove.assistant.number}) akan dipindahkan dari ${item?.className ?? 'kelas ini'} ke ${pendingMove.target.className}. Jadwal kelas tetap di masing-masing kelas dan tidak ikut berpindah.`
            : ''
        }
        confirmLabel={busy ? 'Memindahkan…' : 'Pindahkan Asprak'}
        busy={busy}
        onConfirm={() => void confirmMove()}
        onCancel={() => setPendingMove(null)}
      />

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
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingBottom: 40,
    gap: 14,
  },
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
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  moveButton: {
    backgroundColor: colors.paleBlue,
    borderWidth: 1,
    borderColor: '#C5D5FA',
    borderRadius: radius.pill,
    paddingHorizontal: spacing.md,
    paddingVertical: 7,
  },
  moveButtonText: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '800',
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
  moveBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(13, 30, 58, 0.55)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.lg,
  },
  moveSheet: {
    width: '100%',
    maxWidth: 460,
    maxHeight: '85%',
    backgroundColor: colors.white,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.line,
    padding: 20,
    gap: 8,
  },
  moveEyebrow: {
    color: colors.blue,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.8,
  },
  moveTitle: {
    color: colors.navy,
    fontSize: 19,
    fontWeight: '800',
  },
  moveSubtitle: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
    marginBottom: 4,
  },
  moveScroll: { flexGrow: 0 },
  moveScrollContent: { gap: 14, paddingVertical: 4 },
  moveGroup: { gap: 8 },
  moveSectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 0.7,
  },
  moveOptionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.paleBlue,
    borderRadius: 14,
    borderWidth: 1.5,
    borderColor: colors.blue,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  moveOptionSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: colors.background,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  moveOptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexWrap: 'wrap',
  },
  moveOptionPrimaryTitle: {
    color: colors.navy,
    fontSize: 15,
    fontWeight: '800',
  },
  recommendBadge: {
    backgroundColor: colors.lime,
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  recommendBadgeText: {
    color: colors.navy,
    fontSize: 10,
    fontWeight: '800',
  },
  moveArrow: {
    color: colors.blue,
    fontSize: 22,
    fontWeight: '800',
  },
  otherToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.white,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 11,
  },
  otherToggleText: {
    color: colors.navy,
    fontSize: 13,
    fontWeight: '700',
    flex: 1,
  },
  otherToggleChevron: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '800',
    marginLeft: 8,
  },
  moveEmptyBox: {
    backgroundColor: colors.background,
    borderRadius: 12,
    padding: 12,
  },
  moveEmptyText: {
    color: colors.muted,
    fontSize: 12,
    lineHeight: 18,
  },
  moveCancelBtn: {
    marginTop: 6,
    minHeight: 44,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveCancelText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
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
