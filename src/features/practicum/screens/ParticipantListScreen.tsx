import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { CsvImport } from '../../imports/CsvImport';
import { watchLabLocations, watchCourseLabSettings, type CourseLabSettings, type LabLocation } from '../../assistant/lab-locations';
import { resolveCourseLabs } from '../../assistant/lab-location-policy';
import { practitionerCsvHeaders, parsePractitionerRow } from '../practitioner-csv';
import { ActionButton } from '../../../components/ActionButton';
import { ConfirmationModal } from '../../../components/ConfirmationModal';
import { NoticeModal } from '../../../components/NoticeModal';
import { Text } from '../../../components/Text';
import { colors as themeColors } from '../../../theme/tokens';
import { getPracticumRepository } from '../client';
import { InlineAction } from '../components/InlineAction';
import { PracticumField } from '../components/PracticumField';
import { PracticumHeader } from '../components/PracticumHeader';
import { EmptyState, ErrorState, LoadingState } from '../components/StateViews';
import { SyncStatusBanner } from '../components/SyncStatusBanner';
import { practicumErrorMessage } from '../errors';
import { useParticipants, usePracticumClass } from '../hooks';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';
import type { PracticumClass, PracticumDirectoryUser, PracticumParticipant } from '../types';

function classGroupBase(name: string): string {
  const cleaned = name.trim().replace(/\s+/g, ' ').toLowerCase();
  const stripped = cleaned.replace(/(?:[\s_-]+(?:lab|klp|kelompok)?\s*\d+|\(\d+\))$/i, '').trim();
  return stripped || cleaned;
}

export function ParticipantListScreen({ classId }: { classId: string }) {
  const router = useRouter();
  const classState = usePracticumClass(classId);
  const participants = useParticipants(classId);
  const [labs, setLabs] = useState<LabLocation[]>([]);
  const [settings, setSettings] = useState<CourseLabSettings | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [term, setTerm] = useState('');
  const [results, setResults] = useState<PracticumDirectoryUser[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ title: string; message: string; eyebrow?: string } | null>(null);
  const [pendingRemove, setPendingRemove] = useState<PracticumParticipant | null>(null);
  const [moveDraft, setMoveDraft] = useState<{
    participant: PracticumParticipant;
    sameClassPartners: PracticumClass[];
    otherClasses: PracticumClass[];
  } | null>(null);
  const [showOtherMoveOptions, setShowOtherMoveOptions] = useState(false);
  const [pendingMove, setPendingMove] = useState<{ participant: PracticumParticipant; target: PracticumClass } | null>(null);
  const searchSequence = useRef(0);

  function showErrorNotice(cause: unknown, fallbackTitle = 'Tindakan Gagal') {
    const message = practicumErrorMessage(cause);
    const isRoleConflict = message.toLowerCase().includes('asprak');
    setNotice({
      eyebrow: isRoleConflict ? 'KONFLIK PERAN' : 'PERHATIAN',
      title: isRoleConflict ? 'Tidak Dapat Ditambahkan' : fallbackTitle,
      message,
    });
  }

  const courseName = classState.item?.courseName;
  const labId = classState.item?.labId;
  const courseLabs = courseName
    ? resolveCourseLabs(labs, courseName, settings?.courseName === courseName ? settings.labIds : undefined)
    : [];
  const rosterLab = courseLabs.find((lab) => lab.id === labId);
  useEffect(() => watchLabLocations(setLabs, (cause) => showErrorNotice(cause, 'Gagal Memuat Lab')), []);
  useEffect(() => {
    if (courseName) return watchCourseLabSettings(courseName, setSettings, (cause) => showErrorNotice(cause, 'Gagal Memuat Pengaturan'));
  }, [courseName]);

  async function chooseRosterLab(id: string) {
    if (busyId || importBusy) return;
    setBusyId(id);
    try {
      await getPracticumRepository().setRosterLab(classId, id);
      await classState.reload();
    } catch (cause) { showErrorNotice(cause, 'Gagal Menetapkan Lab'); }
    finally { setBusyId(null); }
  }

  function goBack() {
    if (router.canGoBack()) {
      router.back();
    } else {
      router.replace(`/kelas/${classId}`);
    }
  }

  const search = useCallback(async () => {
    const query = term.trim();
    const sequence = ++searchSequence.current;
    if (!query) {
      setResults([]);
      setSearchError('');
      setSearching(false);
      return;
    }
    setSearching(true);
    setSearchError('');
    setResults([]);
    try {
      const users = await getPracticumRepository().searchDirectoryUsers(query);
      if (sequence !== searchSequence.current) return;
      setResults(users);
      if (users.length === 0) setSearchError('Pengguna tidak ditemukan.');
    } catch (cause) {
      if (sequence !== searchSequence.current) return;
      setSearchError(practicumErrorMessage(cause));
    } finally {
      if (sequence === searchSequence.current) setSearching(false);
    }
  }, [term]);

  useEffect(() => {
    const timer = setTimeout(() => { void search(); }, term.trim() ? 250 : 0);
    return () => clearTimeout(timer);
  }, [search, term]);

  async function add(user: PracticumDirectoryUser) {
    if (busyId || importBusy || !rosterLab) return;
    setBusyId(user.uid);
    try {
      await getPracticumRepository().addParticipant({
        classId,
        userId: user.uid,
        studentName: user.name,
        studentNumber: user.number,
      });
      setResults((previous) => previous.filter((item) => item.uid !== user.uid));
      await participants.reload();
    } catch (cause) {
      showErrorNotice(cause, 'Gagal Menambahkan Peserta');
    } finally {
      setBusyId(null);
    }
  }

  async function prepareMove(participant: PracticumParticipant) {
    if (busyId || importBusy || !courseName) return;
    setBusyId(participant.userId);
    try {
      const available = await getPracticumRepository().listClassesForAslab([courseName]);
      const targets = available.filter(
        (item) =>
          item.id !== classId &&
          !item.archivedAt &&
          (!item.labId || courseLabs.some((lab) => lab.id === item.labId)),
      );
      if (!targets.length) {
        throw new Error('Belum ada kelas tujuan aktif lain dalam mata kuliah ini.');
      }
      const currentName = classState.item?.className ?? '';
      const currentBase = classGroupBase(currentName);
      const sameClassPartners = targets.filter(
        (item) => classGroupBase(item.className) === currentBase,
      );
      const partnerIds = new Set(sameClassPartners.map((item) => item.id));
      const otherClasses = targets.filter((item) => !partnerIds.has(item.id));
      setShowOtherMoveOptions(sameClassPartners.length === 0);
      setMoveDraft({ participant, sameClassPartners, otherClasses });
    } catch (cause) { showErrorNotice(cause, 'Belum Bisa Dipindahkan'); }
    finally { setBusyId(null); }
  }

  async function move() {
    if (!pendingMove || busyId || importBusy) return;
    setBusyId(pendingMove.participant.userId);
    try {
      await getPracticumRepository().moveParticipant(classId, pendingMove.target.id, pendingMove.participant.userId);
      setPendingMove(null);
      await participants.reload();
    } catch (cause) { setPendingMove(null); showErrorNotice(cause, 'Gagal Memindahkan Peserta'); }
    finally { setBusyId(null); }
  }

  async function remove() {
    if (!pendingRemove || busyId || importBusy) return;
    setBusyId(pendingRemove.userId);
    try {
      await getPracticumRepository().removeParticipant(classId, pendingRemove.userId);
      setPendingRemove(null);
      await participants.reload();
    } catch (cause) {
      setPendingRemove(null);
      showErrorNotice(cause, 'Gagal Menghapus Peserta');
    } finally {
      setBusyId(null);
    }
  }

  const loading =
    (classState.status === 'loading' || participants.status === 'loading') &&
    participants.items.length === 0;
  const error = classState.error ?? participants.error;

  return (
    <View style={styles.screen}>
      <PracticumHeader
        eyebrow="Aslab"
        title="Kelola Peserta"
        subtitle={classState.item?.className ?? 'Peserta praktikum kelas.'}
        onBack={goBack}
      />

      <SyncStatusBanner
        error={classState.syncError ?? participants.syncError}
        fromCache={classState.fromCache || participants.fromCache}
        onRetry={() => {
          classState.retrySync();
          participants.retrySync();
        }}
      />

      {loading ? <LoadingState message="Memuat peserta…" /> : null}

      {!loading && error ? (
        <ErrorState
          message={error}
          onRetry={() => {
            void classState.reload();
            void participants.reload();
          }}
        />
      ) : null}

      {!loading && !error ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Lab roster</Text>
            {rosterLab ? <Text>{rosterLab.name} · {courseName}</Text> : labId ? (
              <Text style={styles.note}>Lab roster tidak aktif pada mata kuliah ini. Periksa tautan lab.</Text>
            ) : (
              <>
                <Text style={styles.note}>Tetapkan lab untuk roster kelas sebelum menambah Praktikan.</Text>
                {courseLabs.map((lab) => <ActionButton key={lab.id} title={lab.name} secondary disabled={!!busyId}
                  onPress={() => void chooseRosterLab(lab.id)} />)}
                {courseLabs.length === 0 && <Text>Tautkan lab ke mata kuliah ini terlebih dahulu.</Text>}
              </>
            )}
          </View>
          {rosterLab && <>
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Tambah Praktikan</Text>
            <Text style={styles.note}>
              Cari praktikan berdasarkan NIM atau nama, lalu tambahkan ke kelas.
            </Text>
            <PracticumField
              label="Cari NIM atau nama"
              value={term}
              onChangeText={(value) => {
                searchSequence.current += 1;
                setTerm(value);
                setResults([]);
                setSearchError('');
              }}
              placeholder="Contoh: 240101001 atau Alya"
              autoCapitalize="none"
            />
            <ActionButton
              title={searching ? 'Mencari…' : 'Cari Pengguna'}
              onPress={() => {
                void search();
              }}
              disabled={searching || !term.trim()}
            />
            {searchError ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {searchError}
              </Text>
            ) : null}
            {results.length > 0 ? (
              <View style={styles.results}>
                {results.map((user) => (
                  <View key={user.uid} style={styles.resultRow}>
                    <View style={styles.resultInfo}>
                      <Text style={styles.name}>{user.name}</Text>
                      <Text style={styles.meta}>{user.number}</Text>
                    </View>
                    <InlineAction
                      label={busyId === user.uid ? 'Menambah…' : 'Tambah'}
                      variant="primary"
                      disabled={!!busyId || importBusy}
                      onPress={() => {
                        void add(user);
                      }}
                    />
                  </View>
                ))}
              </View>
            ) : null}
            {searching && results.length === 0 ? (
              <Text style={styles.meta}>Mencari peserta...</Text>
            ) : null}
          </View>

          <View style={styles.card}>
            <CsvImport
              title="Unggah Praktikan (CSV)"
              filename="template-praktikan-techlab.csv"
              headers={practitionerCsvHeaders}
              sampleRow={['240101001']}
              validate={parsePractitionerRow}
              identity={(number) => number}
              onBusyChange={setImportBusy}
              check={async (number) => {
                const user = await getPracticumRepository().resolvePractitionerByNumber(number);
                if (classState.item?.assistantIds.includes(user.uid)) {
                  throw new Error(`${user.name} sudah menjadi Asprak di kelas ini.`);
                }
                if (participants.items.some((entry) => entry.userId === user.uid)) {
                  return `${user.name} · ${user.number} (sudah terdaftar di kelas ini)`;
                }
                return `${user.name} · ${user.number}`;
              }}
              save={async (number) => {
                if (busyId) throw new Error('Tunggu perubahan peserta yang sedang berjalan.');
                const repo = getPracticumRepository();
                const user = await repo.resolvePractitionerByNumber(number);
                await repo.addParticipant(
                  { classId, userId: user.uid, studentName: user.name, studentNumber: user.number },
                  true,
                );
                await participants.reload();
                return `${user.name} terdaftar di roster.`;
              }}
            />
          </View>
          </>}
          <View style={styles.card}>
            <Text style={styles.cardTitle}>Peserta Terdaftar</Text>
            {participants.items.length === 0 ? (
              <EmptyState
                title="Belum ada peserta"
                message="Tambahkan praktikan melalui pencarian di atas."
              />
            ) : (
              <View style={styles.results}>
                {participants.items.map((participant) => (
                  <View key={participant.id} style={styles.resultRow}>
                    <View style={styles.resultInfo}>
                      <Text style={styles.name}>{participant.studentName}</Text>
                      <Text style={styles.meta}>{participant.studentNumber}</Text>
                    </View>
                    {!!courseName && (
                      <InlineAction
                        label="Pindah lab"
                        variant="primary"
                        disabled={!!busyId || importBusy}
                        onPress={() => void prepareMove(participant)}
                      />
                    )}
                    <InlineAction
                      label="Hapus"
                      variant="danger"
                      disabled={!!busyId || importBusy}
                      onPress={() => setPendingRemove(participant)}
                    />
                  </View>
                ))}
              </View>
            )}
          </View>
        </ScrollView>
      ) : null}

      <Modal
        visible={moveDraft !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setMoveDraft(null)}
      >
        <View style={styles.moveBackdrop}>
          <View style={styles.moveSheet}>
            <Text style={styles.moveEyebrow}>PINDAH LAB PRAKTIKAN</Text>
            <Text style={styles.moveTitle}>
              {moveDraft?.participant.studentName ?? 'Praktikan'}
            </Text>
            <Text style={styles.moveSubtitle}>
              {moveDraft?.participant.studentNumber ?? ''} · Dari {classState.item?.className ?? 'kelas ini'}
              {courseName ? ` (${courseName})` : ''}
            </Text>

            <ScrollView
              style={styles.moveScroll}
              contentContainerStyle={styles.moveScrollContent}
              showsVerticalScrollIndicator={false}
            >
              <View style={styles.moveGroup}>
                <Text style={styles.moveSectionLabel}>1. KELAS SAMA, BEDA KELOMPOK LAB</Text>
                {moveDraft && moveDraft.sameClassPartners.length > 0 ? (
                  moveDraft.sameClassPartners.map((item) => {
                    const targetLabName = courseLabs.find((lab) => lab.id === item.labId)?.name;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="button"
                        onPress={() => {
                          setPendingMove({ participant: moveDraft.participant, target: item });
                          setMoveDraft(null);
                        }}
                        style={({ pressed }) => [styles.moveOptionPrimary, pressed && styles.moveOptionPressed]}
                      >
                        <View style={styles.moveOptionInfo}>
                          <View style={styles.moveOptionHeader}>
                            <Text style={styles.moveOptionPrimaryTitle}>{item.className}</Text>
                            <View style={styles.recommendBadge}>
                              <Text style={styles.recommendBadgeText}>Rekomendasi</Text>
                            </View>
                          </View>
                          <Text style={styles.moveOptionMeta}>
                            {item.studentIds.length} praktikan
                            {targetLabName ? ` · ${targetLabName}` : ''}
                          </Text>
                        </View>
                        <Text style={styles.moveOptionArrow}>›</Text>
                      </Pressable>
                    );
                  })
                ) : (
                  <View style={styles.moveEmptyBox}>
                    <Text style={styles.moveEmptyText}>
                      Belum ada kelompok lab pasangan untuk kelas ini (mis. Informatika A-2). Gunakan Opsi Lain di bawah.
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
                      style={({ pressed }) => [styles.otherToggleBtn, pressed && styles.moveOptionPressed]}
                    >
                      <Text style={styles.otherToggleText}>
                        {showOtherMoveOptions
                          ? `Sembunyikan kelas lain (${moveDraft.otherClasses.length})`
                          : `Pilih kelas lain jika tetap bentrok (${moveDraft.otherClasses.length})`}
                      </Text>
                      <Text style={styles.otherToggleChevron}>{showOtherMoveOptions ? '▴' : '▾'}</Text>
                    </Pressable>

                    {showOtherMoveOptions &&
                      moveDraft.otherClasses.map((item) => {
                        const targetLabName = courseLabs.find((lab) => lab.id === item.labId)?.name;
                        return (
                          <Pressable
                            key={item.id}
                            accessibilityRole="button"
                            onPress={() => {
                              setPendingMove({ participant: moveDraft.participant, target: item });
                              setMoveDraft(null);
                            }}
                            style={({ pressed }) => [styles.moveOptionSecondary, pressed && styles.moveOptionPressed]}
                          >
                            <View style={styles.moveOptionInfo}>
                              <Text style={styles.moveOptionSecondaryTitle}>{item.className}</Text>
                              <Text style={styles.moveOptionMeta}>
                                {item.studentIds.length} praktikan
                                {targetLabName ? ` · ${targetLabName}` : ''}
                              </Text>
                            </View>
                            <Text style={styles.moveOptionArrow}>›</Text>
                          </Pressable>
                        );
                      })}
                  </>
                ) : (
                  <View style={styles.moveEmptyBox}>
                    <Text style={styles.moveEmptyText}>
                      Tidak ada kelas lain pada mata kuliah {courseName}.
                    </Text>
                  </View>
                )}
              </View>
            </ScrollView>

            <Pressable
              accessibilityRole="button"
              onPress={() => setMoveDraft(null)}
              style={({ pressed }) => [styles.moveCancelBtn, pressed && styles.moveOptionPressed]}
            >
              <Text style={styles.moveCancelText}>Batal Pindah</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <NoticeModal
        visible={notice !== null}
        eyebrow={notice?.eyebrow ?? 'PERHATIAN'}
        title={notice?.title ?? 'Tindakan Gagal'}
        message={notice?.message ?? ''}
        tone="danger"
        onClose={() => setNotice(null)}
      />

      <ConfirmationModal visible={!!pendingMove} title="Pindahkan Praktikan?"
        description={pendingMove ? `${pendingMove.participant.studentName} akan pindah ke ${pendingMove.target.className}. Jadwal dan catatan lama tetap tersimpan.` : ''}
        confirmLabel="Pindahkan" busy={!!busyId} onConfirm={() => void move()} onCancel={() => setPendingMove(null)} />
      <ConfirmationModal
        visible={!!pendingRemove}
        eyebrow="KONFIRMASI PESERTA"
        title="Hapus peserta ini?"
        description={`${pendingRemove?.studentName ?? ''} akan dikeluarkan dari kelas. Riwayat presensi dan izin tetap tersimpan.`}
        confirmLabel="Hapus Peserta"
        onConfirm={() => {
          void remove();
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
    gap: spacing.lg,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  cardTitle: {
    color: colors.text,
    fontSize: typography.bodyLarge,
    fontWeight: fontWeights.bold,
  },
  note: {
    color: colors.textMuted,
    fontSize: typography.secondary,
    lineHeight: lineHeights.body,
  },
  results: { gap: spacing.sm },
  resultRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  resultInfo: { flex: 1, gap: 2 },
  name: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: fontWeights.semibold,
  },
  meta: {
    color: colors.textMuted,
    fontSize: typography.caption,
  },
  error: {
    color: colors.danger,
    fontSize: typography.body,
    lineHeight: lineHeights.body,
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
    backgroundColor: colors.surface,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.sm,
  },
  moveEyebrow: {
    color: colors.primary,
    fontSize: 11,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.8,
  },
  moveTitle: {
    color: colors.text,
    fontSize: 19,
    fontWeight: fontWeights.bold,
  },
  moveSubtitle: {
    color: colors.textMuted,
    fontSize: typography.caption,
    lineHeight: 18,
    marginBottom: spacing.xs,
  },
  moveScroll: {
    flexGrow: 0,
  },
  moveScrollContent: {
    gap: spacing.md,
    paddingVertical: spacing.xs,
  },
  moveGroup: {
    gap: spacing.xs,
  },
  moveSectionLabel: {
    color: colors.textMuted,
    fontSize: 11,
    fontWeight: fontWeights.bold,
    letterSpacing: 0.7,
  },
  moveOptionPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.primary,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.md,
  },
  moveOptionSecondary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  moveOptionPressed: { opacity: 0.8 },
  moveOptionInfo: { flex: 1, gap: 3 },
  moveOptionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    flexWrap: 'wrap',
  },
  moveOptionPrimaryTitle: {
    color: themeColors.navy,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
  moveOptionSecondaryTitle: {
    color: colors.text,
    fontSize: typography.body,
    fontWeight: fontWeights.semibold,
  },
  recommendBadge: {
    backgroundColor: themeColors.lime,
    borderRadius: radius.pill,
    paddingHorizontal: spacing.sm,
    paddingVertical: 2,
  },
  recommendBadgeText: {
    color: themeColors.navy,
    fontSize: 10,
    fontWeight: fontWeights.bold,
  },
  moveOptionMeta: {
    color: colors.textMuted,
    fontSize: typography.caption,
  },
  moveOptionArrow: {
    color: colors.primary,
    fontSize: 22,
    fontWeight: fontWeights.bold,
    paddingLeft: spacing.xs,
  },
  otherToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
  },
  otherToggleText: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.semibold,
    flex: 1,
  },
  otherToggleChevron: {
    color: colors.textMuted,
    fontSize: 14,
    fontWeight: fontWeights.bold,
    marginLeft: spacing.xs,
  },
  moveEmptyBox: {
    backgroundColor: colors.background,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  moveEmptyText: {
    color: colors.textMuted,
    fontSize: typography.caption,
    lineHeight: 18,
  },
  moveCancelBtn: {
    marginTop: spacing.xs,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  moveCancelText: {
    color: colors.textMuted,
    fontSize: typography.body,
    fontWeight: fontWeights.bold,
  },
});
