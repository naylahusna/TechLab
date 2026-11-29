import { Redirect } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { ActionButton } from '../../components/ActionButton';
import { AppPage } from '../../components/AppPage';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { Text } from '../../components/Text';
import { roleLabels } from '../../core/roles';
import { colors, radius, spacing } from '../../theme/tokens';
import { FormField } from '../auth/AuthForm';
import { useAuth } from '../auth/AuthProvider';
import { authErrorMessage, rejectionReasonLabels, type UserProfile } from '../auth/model';
import {
  changeUserRole,
  getTrackedAsprakClassIds,
  listAssignmentOptions,
  watchUsers,
  type AssignmentClassOption,
  type RoleChange,
} from './users';

const filters = [
  { value: 'semua', label: 'Semua' },
  { value: 'calon_asprak', label: 'Menunggu' },
  { value: 'asisten', label: 'Asprak aktif' },
  { value: 'riwayat', label: 'Riwayat' },
] as const;
type Filter = typeof filters[number]['value'];

const NO_CLASS_CHOICE = '__no_class__';

type ActionVariant = 'primary' | 'outlineDanger' | 'outlineMuted';

function availableActions({ role, rejectionReason }: UserProfile) {
  if (role === 'calon_asprak') {
    return [
      { label: 'Setujui pengajuan', nextRole: 'asisten', variant: 'primary' as ActionVariant },
      {
        label: 'Tolak: belum punya akun Praktikan',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'no_practitioner_account',
        variant: 'outlineDanger' as ActionVariant,
      },
      {
        label: 'Tolak: alasan lain',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'other',
        variant: 'outlineMuted' as ActionVariant,
      },
    ] as const;
  }
  if (role === 'asprak_ditolak' && !rejectionReason) {
    return [
      {
        label: 'Catat belum punya akun Praktikan',
        nextRole: 'asprak_ditolak',
        rejectionReason: 'no_practitioner_account',
        variant: 'outlineMuted' as ActionVariant,
      },
    ] as const;
  }
  if (role === 'asisten') {
    return [
      {
        label: 'Cabut penugasan Asprak',
        nextRole: 'asprak_dicabut',
        variant: 'outlineDanger' as ActionVariant,
      },
    ] as const;
  }
  return [];
}

function roleBadgeStyle(role: UserProfile['role']) {
  switch (role) {
    case 'asisten':
      return { bg: colors.lime, text: colors.navy };
    case 'calon_asprak':
      return { bg: colors.peach, text: '#8C4310' };
    case 'asprak_ditolak':
    case 'asprak_dicabut':
      return { bg: '#FCE8E8', text: colors.danger };
    default:
      return { bg: colors.paleBlue, text: colors.blue };
  }
}

export function AdminUsersScreen() {
  const { profile } = useAuth();
  if (!profile) return <Redirect href="/" />;
  if (profile.role !== 'admin') return <Redirect href="/jadwal" />;
  return <UserDirectory key={profile.uid} />;
}

function UserDirectory() {
  const [users, setUsers] = useState<UserProfile[] | null>(null);
  const [fromCache, setFromCache] = useState(true);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('semua');
  const [pending, setPending] = useState<RoleChange | null>(null);
  const [assignment, setAssignment] = useState<{
    change: RoleChange;
    classes: AssignmentClassOption[];
  } | null>(null);
  const [selectedChoice, setSelectedChoice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState<Record<string, { message: string; error: boolean }>>({});
  const [attempt, setAttempt] = useState(0);

  useEffect(
    () =>
      watchUsers(
        (accounts, cached) => {
          setLoadError('');
          setUsers(accounts);
          setFromCache(cached);
        },
        (error) => {
          setUsers(null);
          setLoadError(authErrorMessage(error));
        },
      ),
    [attempt],
  );

  const needle = query.trim().toLowerCase();
  const filtered = users?.filter((user) => {
    const historical = user.role === 'asprak_ditolak' || user.role === 'asprak_dicabut';
    const matchesFilter =
      filter === 'semua'
        ? !historical
        : filter === 'riwayat'
          ? historical
          : user.role === filter;
    return (
      matchesFilter &&
      (user.name.toLowerCase().includes(needle) || user.number.toLowerCase().includes(needle))
    );
  });
  const currentTarget = users?.find(({ uid }) => uid === pending?.user.uid);

  async function prepare(change: RoleChange) {
    if (writing.current || fromCache) return;
    if (change.nextRole === 'asprak_ditolak') {
      setPending(change);
      return;
    }
    writing.current = true;
    setBusy(true);
    setAssignment(null);
    setSelectedChoice(null);
    try {
      const classes = await listAssignmentOptions(change.user, change.nextRole);
      if (!classes.length) {
        if (change.nextRole === 'asisten') {
          setPending({ ...change, classLabel: 'Tanpa penugasan kelas' });
          return;
        }
        const tracked = await getTrackedAsprakClassIds(change.user.uid);
        if (tracked.length > 0) {
          throw new Error(
            'Asprak ini tidak ditugaskan pada kelas dalam cakupanmu, tetapi masih aktif pada penugasan lain.',
          );
        }
        setPending({ ...change, classLabel: 'Cabut akses Asprak' });
        return;
      }
      const firstSelectable = classes.find((item) => !item.conflictReason);
      setSelectedChoice(
        firstSelectable?.id ?? (change.nextRole === 'asisten' ? NO_CLASS_CHOICE : null),
      );
      setAssignment({ change, classes });
    } catch (error) {
      setFeedback((previous) => ({
        ...previous,
        [change.user.uid]: { message: authErrorMessage(error), error: true },
      }));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  function proceedWithAssignment() {
    if (!assignment || !selectedChoice) return;
    if (selectedChoice === NO_CLASS_CHOICE) {
      setPending({ ...assignment.change, classLabel: 'Tanpa penugasan kelas' });
      setAssignment(null);
      setSelectedChoice(null);
      return;
    }
    const chosen = assignment.classes.find((item) => item.id === selectedChoice);
    if (!chosen || chosen.conflictReason) return;
    setPending({ ...assignment.change, classId: chosen.id, classLabel: chosen.label });
    setAssignment(null);
    setSelectedChoice(null);
  }

  async function confirm() {
    if (!pending || writing.current || fromCache || currentTarget?.role !== pending.user.role)
      return;
    writing.current = true;
    setBusy(true);
    setPending(null);
    setFeedback((previous) => ({
      ...previous,
      [pending.user.uid]: { message: 'Memproses perubahan…', error: false },
    }));
    try {
      const role = await changeUserRole(pending);
      const message =
        pending.nextRole === 'asprak_dicabut' && role === 'asisten'
          ? 'Penugasan ini dicabut. Penugasan di kelas lain tetap aktif.'
          : role === 'asprak_dicabut'
            ? 'Penugasan terakhir dan akses Asprak sudah dicabut.'
            : role === 'asisten'
              ? pending.classId
                ? 'Pengajuan disetujui dan penugasan aktif.'
                : 'Pengajuan disetujui. Asprak dapat ditugaskan ke kelas di menu Kelola Asprak.'
              : 'Status pengajuan diperbarui.';
      setFeedback((previous) => ({
        ...previous,
        [pending.user.uid]: { message, error: false },
      }));
    } catch (error) {
      setFeedback((previous) => ({
        ...previous,
        [pending.user.uid]: { message: authErrorMessage(error), error: true },
      }));
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }

  const assignmentIsApproval = assignment?.change.nextRole === 'asisten';

  return (
    <AppPage title="Kelola pengguna" subtitle="Tinjau pengajuan dan kelola akses asprak TechLab.">
      <View style={styles.card}>
        <FormField label="Cari nama atau NIM / ID" value={query} onChangeText={setQuery} />
        <View style={styles.filters}>
          {filters.map(({ value, label }) => (
            <Pressable
              key={value}
              accessibilityRole="button"
              accessibilityState={{ selected: value === filter }}
              onPress={() => setFilter(value)}
              style={[styles.filter, value === filter && styles.selected]}
            >
              <Text style={[styles.filterLabel, value === filter && styles.selectedLabel]}>
                {label}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>

      {!!loadError && (
        <View style={styles.card}>
          <Text accessibilityRole="alert" style={styles.error}>
            {loadError}
          </Text>
          <ActionButton
            title="Muat ulang"
            secondary
            onPress={() => {
              setLoadError('');
              setAttempt((value) => value + 1);
            }}
          />
        </View>
      )}

      {!loadError && users === null && <Text style={styles.detail}>Memuat pengguna…</Text>}
      {users !== null && fromCache && (
        <Text style={styles.detail}>Menunggu data server untuk mengubah peran.</Text>
      )}
      {filtered?.length === 0 && (
        <Text style={styles.detail}>
          {filter === 'riwayat'
            ? 'Riwayat penolakan dan pencabutan masih kosong.'
            : 'Tidak ada pengguna yang cocok.'}
        </Text>
      )}

      {filtered?.map((user) => {
        const badge = roleBadgeStyle(user.role);
        const actions = availableActions(user);
        return (
          <View key={user.uid} style={styles.card}>
            <View style={styles.userHeader}>
              <View style={styles.userIdentity}>
                <Text style={styles.name}>{user.name}</Text>
                <Text style={styles.detail}>{user.number}</Text>
              </View>
              <View style={[styles.roleBadge, { backgroundColor: badge.bg }]}>
                <Text style={[styles.roleBadgeText, { color: badge.text }]}>
                  {roleLabels[user.role]}
                </Text>
              </View>
            </View>

            {user.rejectionReason && (
              <Text style={styles.reasonNote}>{rejectionReasonLabels[user.rejectionReason]}</Text>
            )}

            {feedback[user.uid] && (
              <View
                accessibilityLiveRegion="polite"
                style={[styles.feedback, feedback[user.uid].error && styles.feedbackError]}
              >
                {feedback[user.uid].error && (
                  <Text style={styles.errorTitle}>Perubahan akses gagal</Text>
                )}
                <Text
                  accessibilityRole={feedback[user.uid].error ? 'alert' : undefined}
                  style={feedback[user.uid].error ? styles.error : styles.success}
                >
                  {feedback[user.uid].message}
                </Text>
              </View>
            )}

            {actions.length > 0 && (
              <View style={styles.actions}>
                {actions.map((action) => {
                  const disabled = busy || fromCache;
                  if (action.variant === 'primary') {
                    return (
                      <ActionButton
                        key={action.label}
                        title={action.label}
                        disabled={disabled}
                        onPress={() =>
                          void prepare({
                            user,
                            nextRole: action.nextRole,
                            rejectionReason:
                              'rejectionReason' in action ? action.rejectionReason : undefined,
                          })
                        }
                      />
                    );
                  }
                  const isDanger = action.variant === 'outlineDanger';
                  return (
                    <Pressable
                      key={action.label}
                      accessibilityRole="button"
                      accessibilityLabel={action.label}
                      accessibilityState={{ disabled }}
                      disabled={disabled}
                      onPress={() =>
                        void prepare({
                          user,
                          nextRole: action.nextRole,
                          rejectionReason:
                            'rejectionReason' in action ? action.rejectionReason : undefined,
                        })
                      }
                      style={({ pressed }) => [
                        styles.outlineAction,
                        isDanger ? styles.outlineDanger : styles.outlineMuted,
                        disabled && styles.outlineDisabled,
                        pressed && !disabled && styles.pressed,
                      ]}
                    >
                      <Text
                        style={[
                          styles.outlineActionText,
                          isDanger ? styles.outlineDangerText : styles.outlineMutedText,
                          disabled && styles.outlineDisabledText,
                        ]}
                      >
                        {action.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            )}
          </View>
        );
      })}

      <Modal
        visible={assignment !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => {
          setAssignment(null);
          setSelectedChoice(null);
        }}
      >
        <SafeAreaView style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Kembali"
              onPress={() => {
                setAssignment(null);
                setSelectedChoice(null);
              }}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            >
              <Text style={styles.backButtonText}>‹ Kembali</Text>
            </Pressable>
            <Text style={styles.modalEyebrow}>
              {assignmentIsApproval ? 'PERSETUJUAN ASPRAK' : 'CABUT PENUGASAN'}
            </Text>
            <Text style={styles.modalTitle}>
              {assignmentIsApproval ? 'Pilih Kelas Penugasan' : 'Pilih Kelas yang Dicabut'}
            </Text>
            <Text style={styles.modalSubtitle}>
              {assignmentIsApproval
                ? 'Tentukan kelas awal untuk Asprak ini atau setujui tanpa kelas terlebih dahulu.'
                : 'Pilih kelas yang akses Asprak-nya akan dicabut.'}
            </Text>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalContent}
            showsVerticalScrollIndicator={false}
          >
            {assignment && (
              <View style={styles.applicantBanner}>
                <Text style={styles.applicantLabel}>AKUN TERPILIH</Text>
                <Text style={styles.applicantName}>{assignment.change.user.name}</Text>
                <Text style={styles.applicantMeta}>
                  {assignment.change.user.number} · {roleLabels[assignment.change.user.role]}
                </Text>
              </View>
            )}

            <Text style={styles.pickerSectionLabel}>
              {assignmentIsApproval ? 'DAFTAR KELAS DALAM CAKUPANMU' : 'KELAS YANG SEDANG DIAMPU'}
            </Text>

            {assignment?.classes.map((item) => {
              const selected = selectedChoice === item.id;
              const blocked = Boolean(item.conflictReason);
              return (
                <Pressable
                  key={item.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected, disabled: blocked }}
                  disabled={blocked}
                  onPress={() => setSelectedChoice(item.id)}
                  style={({ pressed }) => [
                    styles.choiceCard,
                    selected && styles.choiceCardSelected,
                    blocked && styles.choiceCardBlocked,
                    pressed && !blocked && styles.pressed,
                  ]}
                >
                  <View style={styles.choiceBody}>
                    <Text style={styles.choiceCourse}>{item.courseName}</Text>
                    <Text style={[styles.choiceTitle, blocked && styles.choiceTitleBlocked]}>
                      {item.className}
                    </Text>
                    {item.conflictReason && (
                      <View style={styles.conflictPill}>
                        <Text style={styles.conflictText}>{item.conflictReason}</Text>
                      </View>
                    )}
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      selected && styles.radioOuterSelected,
                      blocked && styles.radioOuterBlocked,
                    ]}
                  >
                    {selected && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              );
            })}

            {assignmentIsApproval && (
              <>
                <Text style={styles.pickerSectionLabel}>OPSI LAINNYA</Text>
                <Pressable
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selectedChoice === NO_CLASS_CHOICE }}
                  onPress={() => setSelectedChoice(NO_CLASS_CHOICE)}
                  style={({ pressed }) => [
                    styles.choiceCard,
                    selectedChoice === NO_CLASS_CHOICE && styles.choiceCardSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.choiceBody}>
                    <Text style={styles.choiceTitle}>Setujui tanpa kelas dulu</Text>
                    <Text style={styles.choiceHelper}>
                      Akun menjadi Asprak aktif dan kelas dapat ditambahkan nanti lewat menu Kelola
                      Asprak.
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.radioOuter,
                      selectedChoice === NO_CLASS_CHOICE && styles.radioOuterSelected,
                    ]}
                  >
                    {selectedChoice === NO_CLASS_CHOICE && <View style={styles.radioInner} />}
                  </View>
                </Pressable>
              </>
            )}
          </ScrollView>

          <View style={styles.modalFooter}>
            <ActionButton
              title={
                assignmentIsApproval
                  ? selectedChoice === NO_CLASS_CHOICE
                    ? 'Lanjutkan Tanpa Kelas'
                    : 'Lanjutkan Persetujuan'
                  : 'Lanjutkan Pencabutan'
              }
              danger={!assignmentIsApproval}
              disabled={!selectedChoice || busy || fromCache}
              onPress={proceedWithAssignment}
            />
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setAssignment(null);
                setSelectedChoice(null);
              }}
              style={({ pressed }) => [styles.cancelLink, pressed && styles.pressed]}
            >
              <Text style={styles.cancelLinkText}>Batal</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>

      <ConfirmationModal
        visible={pending !== null && !fromCache && currentTarget?.role === pending.user.role}
        title="Konfirmasi perubahan akses"
        description={
          pending
            ? `${pending.user.name} (${pending.user.number}) · ${pending.classLabel ?? roleLabels[pending.nextRole]}. ${
                pending.nextRole === 'asisten'
                  ? pending.classId
                    ? 'Akses kelas aktif setelah pengajuan disetujui.'
                    : 'Akun Asprak akan disetujui tanpa penugasan kelas. Kelas dapat ditambahkan nanti di menu Kelola Asprak.'
                  : pending.nextRole === 'asprak_dicabut'
                    ? pending.classId
                      ? 'Akses pada kelas ini akan dicabut.'
                      : 'Akses Asprak akun ini akan dicabut.'
                    : pending.rejectionReason
                      ? rejectionReasonLabels[pending.rejectionReason]
                      : ''
              }`
            : ''
        }
        eyebrow="KONFIRMASI PERAN"
        confirmLabel={
          pending?.nextRole === 'asisten' && !pending.classId
            ? 'Setujui tanpa kelas'
            : 'Konfirmasi'
        }
        confirmTestID="confirm-role-change"
        onConfirm={() => void confirm()}
        onCancel={() => setPending(null)}
      />
    </AppPage>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 12,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    padding: 16,
  },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filter: {
    borderRadius: 999,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.line,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  selected: { backgroundColor: colors.blue, borderColor: colors.blue },
  filterLabel: { color: colors.navy, fontWeight: '700', fontSize: 13 },
  selectedLabel: { color: colors.white },
  userHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 12,
  },
  userIdentity: { flex: 1, gap: 2 },
  name: { fontSize: 17, color: colors.navy, fontWeight: '800' },
  detail: { color: colors.muted, fontSize: 13 },
  roleBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  roleBadgeText: { fontSize: 11, fontWeight: '800' },
  reasonNote: {
    color: colors.muted,
    fontSize: 13,
    backgroundColor: colors.background,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  feedback: {
    padding: 10,
    gap: 4,
    borderRadius: 12,
    backgroundColor: '#F0F9F1',
    borderWidth: 1,
    borderColor: '#CBE6CE',
  },
  feedbackError: {
    backgroundColor: '#FEF2F2',
    borderColor: '#FECACA',
  },
  errorTitle: { color: colors.danger, fontWeight: '800', fontSize: 13 },
  error: { color: colors.danger, fontSize: 13 },
  success: { color: colors.success, fontSize: 13, fontWeight: '600' },
  actions: { gap: 8, marginTop: 4 },
  outlineAction: {
    borderRadius: radius.lg,
    minHeight: 46,
    paddingHorizontal: spacing.lg,
    paddingVertical: 11,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  outlineDanger: {
    backgroundColor: '#FEF2F2',
    borderColor: '#F5C2C2',
  },
  outlineMuted: {
    backgroundColor: colors.background,
    borderColor: colors.line,
  },
  outlineDisabled: {
    backgroundColor: colors.disabled,
    borderColor: colors.disabled,
  },
  outlineActionText: { fontSize: 14, fontWeight: '700', textAlign: 'center' },
  outlineDangerText: { color: colors.danger },
  outlineMutedText: { color: colors.navy },
  outlineDisabledText: { color: colors.muted },
  pressed: { opacity: 0.78 },

  modalScreen: { flex: 1, backgroundColor: colors.background },
  modalHeader: {
    backgroundColor: colors.white,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: 18,
    borderBottomWidth: 1,
    borderBottomColor: colors.line,
    gap: 6,
  },
  backButton: { alignSelf: 'flex-start', paddingVertical: 6, paddingRight: 12 },
  backButtonText: { color: colors.blue, fontSize: 15, fontWeight: '800' },
  modalEyebrow: {
    color: colors.blue,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 2,
  },
  modalTitle: { color: colors.navy, fontSize: 22, fontWeight: '800' },
  modalSubtitle: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  modalScroll: { flex: 1 },
  modalContent: { padding: 20, paddingBottom: 32, gap: 12 },
  applicantBanner: {
    backgroundColor: colors.navy,
    borderRadius: 18,
    padding: 16,
    gap: 4,
  },
  applicantLabel: {
    color: colors.lime,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  applicantName: { color: colors.white, fontSize: 17, fontWeight: '800' },
  applicantMeta: { color: '#D5E1FF', fontSize: 13 },
  pickerSectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 6,
    marginLeft: 2,
  },
  choiceCard: {
    backgroundColor: colors.white,
    borderRadius: 16,
    borderWidth: 1.5,
    borderColor: colors.line,
    padding: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  choiceCardSelected: {
    borderColor: colors.blue,
    backgroundColor: colors.paleBlue,
  },
  choiceCardBlocked: {
    backgroundColor: '#F7F7F5',
    borderColor: colors.line,
    opacity: 0.85,
  },
  choiceBody: { flex: 1, gap: 4 },
  choiceCourse: {
    color: colors.blue,
    fontSize: 12,
    fontWeight: '700',
  },
  choiceTitle: {
    color: colors.navy,
    fontSize: 16,
    fontWeight: '800',
  },
  choiceTitleBlocked: {
    color: colors.muted,
  },
  choiceHelper: {
    color: colors.muted,
    fontSize: 13,
    lineHeight: 19,
  },
  conflictPill: {
    alignSelf: 'flex-start',
    backgroundColor: colors.peach,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    marginTop: 4,
  },
  conflictText: {
    color: '#8C4310',
    fontSize: 11,
    fontWeight: '700',
  },
  radioOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 2,
    borderColor: colors.line,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
  },
  radioOuterSelected: {
    borderColor: colors.blue,
  },
  radioOuterBlocked: {
    borderColor: colors.disabled,
    backgroundColor: colors.background,
  },
  radioInner: {
    width: 11,
    height: 11,
    borderRadius: 6,
    backgroundColor: colors.blue,
  },
  modalFooter: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    padding: 16,
    gap: 8,
  },
  cancelLink: {
    alignItems: 'center',
    paddingVertical: 10,
  },
  cancelLinkText: {
    color: colors.muted,
    fontSize: 14,
    fontWeight: '700',
  },
});
