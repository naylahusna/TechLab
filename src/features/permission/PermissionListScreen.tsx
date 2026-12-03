import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { ScreenHeader } from '../practitioner/components/ScreenHeader';
import { initialsFor } from '../practicum/profile-view';
import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../auth/AuthProvider';
import { EmptyState, ErrorState, LoadingState } from '../practicum/components/StateViews';
import { filterPermissions, permissionLabels, permissionStatusExplanation } from './model';
import { usePermissions } from './hooks';
import { ChoiceChip, dateTime, PermissionBadge, ui } from './ui';
import { colors } from '../../theme/tokens';

type PickerTarget = 'class' | 'session' | null;

export type PermissionListResource = ReturnType<typeof usePermissions>;

export function PermissionListScreen() {
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'participant-or-assistant');
  if (redirect) return <Redirect href={redirect} />;
  if (!profile) return <Redirect href="/" />;
  return <PermissionListContent key={`${profile.uid}:${profile.role}`} />;
}

function PermissionListContent() {
  const resource = usePermissions();
  return <PermissionListPanel resource={resource} />;
}

export function PermissionListPanel({
  resource,
  embedded = false,
}: {
  resource: PermissionListResource;
  embedded?: boolean;
}) {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const onScroll = useTabBarScroll();
  const { profile } = useAuth();
  const assistant = profile?.role === 'asisten';
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [classId, setClassId] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [pickerTarget, setPickerTarget] = useState<PickerTarget>(null);
  const classes = [...new Map(resource.data.map((item) => [item.classId, item.className])).entries()];
  const sessions = [...new Map(resource.data.filter((item) => !classId || item.classId === classId)
    .map((item) => [item.sessionId, item.sessionTitle])).entries()];
  const selectedClassName = classes.find(([id]) => id === classId)?.[1] ?? 'Semua kelas';
  const selectedSessionTitle = sessions.find(([id]) => id === sessionId)?.[1] ?? 'Semua sesi';
  const filteredItems = filterPermissions(resource.data, filter, search, { classId, sessionId });
  const items = assistant
    ? [...filteredItems].sort((a, b) => {
        const pendingPriority = Number(b.status === 'pending') - Number(a.status === 'pending');
        return pendingPriority || b.createdAt.toMillis() - a.createdAt.toMillis();
      })
    : filteredItems;
  const pickerOptions: [string, string][] =
    pickerTarget === 'class'
      ? [['', 'Semua kelas'], ...classes]
      : pickerTarget === 'session'
        ? [['', 'Semua sesi'], ...sessions]
        : [];
  const activePickerValue = pickerTarget === 'class' ? classId : sessionId;
  const body = (
    <>
      <View style={styles.statsRow}>
        {(['pending', 'approved', 'rejected'] as const).map((status, index) => (
          <View
            key={status}
            style={[
              styles.statCard,
              { backgroundColor: [colors.lavender, colors.lime, colors.peach][index] },
            ]}
          >
            <Text style={styles.statValue}>
              {resource.status === 'ready'
                ? resource.data.filter((item) => item.status === status).length
                : '—'}
            </Text>
            <Text style={ui.meta}>{permissionLabels[status]}</Text>
          </View>
        ))}
      </View>
      {!assistant && (
        <ActionButton
          title="+ Ajukan izin"
          onPress={() => router.push('/izin/new')}
          testID="permission-new"
        />
      )}
      <View style={styles.folderShell}>
      <View pointerEvents="none" accessible={false} style={styles.folderTab} />
      <View style={[ui.card, styles.folderCard]}>
        <Text style={ui.eyebrow}>{assistant ? 'PENGAJUAN DARI KELASMU' : 'PENGAJUAN SAYA'}</Text>
        <TextInput
          accessibilityLabel="Cari pengajuan izin"
          placeholder={assistant ? 'Cari nama, NIM, kelas, atau sesi…' : 'Cari kelas atau sesi…'}
          style={[ui.input, styles.searchInput]}
          value={search}
          onChangeText={setSearch}
        />
        <View style={ui.wrap}>
          <ChoiceChip label="Semua" selected={filter === 'all'} onPress={() => setFilter('all')} />
          {Object.entries(permissionLabels).map(([value, label]) => (
            <ChoiceChip
              key={value}
              label={label}
              selected={filter === value}
              onPress={() => setFilter(value)}
            />
          ))}
        </View>
        {assistant && resource.status === 'ready' && (
          <View style={styles.dropdownRow}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Filter kelas: ${selectedClassName}`}
              onPress={() => setPickerTarget('class')}
              style={({ pressed }) => [
                styles.dropdown,
                !!classId && styles.dropdownActive,
                pressed && styles.dropdownPressed,
              ]}
            >
              <View style={styles.dropdownCopy}>
                <Text style={styles.dropdownLabel}>KELAS</Text>
                <Text numberOfLines={1} style={styles.dropdownValue}>
                  {selectedClassName}
                </Text>
              </View>
              <Text style={styles.dropdownChevron}>⌄</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Filter sesi: ${selectedSessionTitle}`}
              onPress={() => setPickerTarget('session')}
              style={({ pressed }) => [
                styles.dropdown,
                !!sessionId && styles.dropdownActive,
                pressed && styles.dropdownPressed,
              ]}
            >
              <View style={styles.dropdownCopy}>
                <Text style={styles.dropdownLabel}>SESI</Text>
                <Text numberOfLines={1} style={styles.dropdownValue}>
                  {selectedSessionTitle}
                </Text>
              </View>
              <Text style={styles.dropdownChevron}>⌄</Text>
            </Pressable>
          </View>
        )}
      </View>
      </View>
      {resource.status === 'ready' && <Text accessibilityLiveRegion="polite" style={ui.meta}>
        Menampilkan {items.length} dari {resource.data.length} pengajuan dalam cakupanmu.
      </Text>}
      {resource.status === 'loading' && <LoadingState message="Memuat pengajuan izin…" />}
      {resource.status === 'error' && (
        <ErrorState message={resource.error!} onRetry={resource.retry} />
      )}
      {resource.cached && resource.status === 'ready' && (
        <View style={ui.notice}>
          <Text style={ui.copy}>
            Menampilkan data tersimpan. Sambungkan internet untuk memastikan status terbaru;
            keputusan baru membutuhkan konfirmasi server.
          </Text>
        </View>
      )}
      {resource.status === 'ready' && items.length === 0 && (
        <EmptyState
          title={resource.data.length ? 'Tidak ada hasil yang cocok' : 'Belum ada pengajuan izin'}
          message={
            resource.data.length
              ? 'Coba ubah pencarian atau pilih status lain.'
              : assistant
                ? 'Pengajuan peserta dari kelas yang kamu tangani akan muncul di sini.'
                : 'Pengajuan yang kamu kirim akan tersimpan di sini beserta keputusan asisten.'
          }
        />
      )}
      {resource.status === 'ready' &&
        items.map((item) => (
          <View key={item.id} style={styles.folderShell}>
            <View pointerEvents="none" accessible={false} style={styles.folderTab} />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Detail izin ${item.studentName} ${item.sessionTitle}`}
            onPress={() => router.push(`/izin/${item.id}`)}
            style={({ pressed }) => [ui.card, styles.folderCard, pressed && { opacity: 0.8 }]}
          >
            <View style={styles.cardHeading}>
              <Text style={styles.classLabel}>{item.className}</Text>
              <PermissionBadge status={item.status} />
            </View>
            <Text style={styles.sessionTitle}>{item.sessionTitle}</Text>
            {assistant && (
              <View style={styles.studentBlock}>
                <Text style={styles.studentName}>{item.studentName}</Text>
                <Text style={ui.meta}>NIM / ID · {item.studentNumber}</Text>
              </View>
            )}
            <Text style={[ui.copy, assistant && styles.reasonPreview]} numberOfLines={2}>
              {item.reason}
            </Text>
            {!assistant && (
              <>
                <Text accessibilityLiveRegion="polite" style={ui.meta}>
                  {permissionStatusExplanation(item.status, resource.cached)}
                </Text>
                <View style={styles.sentimentPreview}>
                  <Text style={ui.eyebrow}>ANALISIS AI</Text>
                  <Text accessibilityLiveRegion="polite" style={styles.sentimentValue}>
                    {item.aiStatus === 'processing'
                      ? 'Sedang dianalisis'
                      : item.aiSentiment
                        ? `Sentimen: ${item.aiSentiment.charAt(0).toLocaleUpperCase('id-ID')}${item.aiSentiment.slice(1)}`
                        : item.aiCategory
                          ? `Kategori: ${item.aiCategory}`
                          : item.aiConsent
                            ? 'Hasil belum tersedia'
                            : 'Tidak digunakan (tinjauan manual)'}
                  </Text>
                </View>
              </>
            )}
            {item.decisionReason && (
              <Text style={ui.copy} numberOfLines={3}>
                Catatan asisten: {item.decisionReason}
              </Text>
            )}
            {item.decidedAt && <Text style={ui.meta}>Diputuskan {dateTime(item.decidedAt)}</Text>}
            <View style={styles.cardFooter}>
              <Text style={[ui.meta, { flexShrink: 1 }]}>{dateTime(item.createdAt)}</Text>
              <Text style={ui.link}>Lihat detail ↗</Text>
            </View>
          </Pressable>
          </View>
        ))}
      <Modal
        visible={pickerTarget !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setPickerTarget(null)}
      >
        <View style={styles.modalRoot}>
          <Pressable style={styles.modalBackdrop} onPress={() => setPickerTarget(null)} />
          <View style={styles.modalCard}>
            <Text style={styles.modalEyebrow}>
              {pickerTarget === 'class' ? 'FILTER KELAS' : 'FILTER SESI'}
            </Text>
            <Text style={styles.modalTitle}>
              {pickerTarget === 'class' ? 'Pilih kelas' : 'Pilih sesi'}
            </Text>
            <ScrollView
              style={styles.modalList}
              contentContainerStyle={styles.modalListContent}
              showsVerticalScrollIndicator={false}
            >
              {pickerOptions.map(([id, label]) => {
                const selected = activePickerValue === id;
                return (
                  <Pressable
                    key={id || '__all__'}
                    accessibilityRole="button"
                    accessibilityLabel={label}
                    accessibilityState={{ selected }}
                    onPress={() => {
                      if (pickerTarget === 'class') {
                        setClassId(id);
                        setSessionId('');
                      } else if (pickerTarget === 'session') {
                        setSessionId(id);
                      }
                      setPickerTarget(null);
                    }}
                    style={({ pressed }) => [
                      styles.modalOption,
                      selected && styles.modalOptionSelected,
                      pressed && styles.dropdownPressed,
                    ]}
                  >
                    <Text
                      style={[
                        styles.modalOptionText,
                        selected && styles.modalOptionTextSelected,
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <ActionButton
              title="Tutup"
              secondary
              onPress={() => setPickerTarget(null)}
            />
          </View>
        </View>
      </Modal>
    </>
  );

  if (embedded) {
    return (
      <View style={styles.embeddedContent}>{body}</View>
    );
  }

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={{ paddingBottom: 74 + insets.bottom + 20 }}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <ScreenHeader
          title={assistant ? 'Pemeriksaan Izin' : 'Pengajuan Izin'}
          subtitle={assistant
            ? 'Tinjau pengajuan dari kelasmu. Keputusan akhir tetap di tanganmu.'
            : 'Ajukan izin dan pantau keputusan asisten.'}
          roleLabel={assistant ? 'Asprak' : 'Praktikan'}
          greeting={profile?.name}
          initials={profile ? initialsFor(profile.name) : undefined}
        />
        <View style={styles.pageContent}>{body}</View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  pageContent: { width: '100%', maxWidth: 720, alignSelf: 'center', padding: 16, gap: 16 },
  statsRow: { flexDirection: 'row', gap: 8 },
  statCard: { flex: 1, minWidth: 0, borderRadius: 18, paddingHorizontal: 12, paddingVertical: 16, gap: 4 },
  statValue: { fontSize: 26, lineHeight: 32, color: colors.navy, fontWeight: '800' },
  searchInput: { fontSize: 14 },
  cardHeading: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 },
  classLabel: { flexGrow: 1, flexShrink: 1, flexBasis: '60%', color: colors.blue, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  sessionTitle: { color: colors.navy, fontSize: 19, lineHeight: 26, fontWeight: '800' },
  studentBlock: { gap: 3 },
  studentName: { color: colors.navy, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  reasonPreview: { backgroundColor: colors.background, padding: 12, borderRadius: 12, fontSize: 13, lineHeight: 21 },
  cardFooter: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 },
  folderShell: {
    position: 'relative',
    marginTop: 8,
    paddingTop: 7,
  },
  folderTab: {
    position: 'absolute',
    top: 0,
    left: 18,
    width: 88,
    height: 17,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    backgroundColor: '#D9F58A',
  },
  folderCard: { borderRadius: 22, padding: 18 },
  embeddedContent: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 32,
    gap: 12,
  },
  dropdownRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 2,
  },
  dropdown: {
    flex: 1,
    minHeight: 50,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.background,
    paddingHorizontal: 12,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  dropdownActive: {
    borderColor: colors.blue,
    backgroundColor: '#EDF1FF',
  },
  dropdownPressed: { opacity: 0.78 },
  dropdownCopy: { flex: 1, gap: 2 },
  dropdownLabel: {
    color: colors.blue,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1,
  },
  dropdownValue: {
    color: colors.navy,
    fontSize: 13,
    fontWeight: '700',
  },
  dropdownChevron: {
    color: colors.blue,
    fontSize: 18,
    lineHeight: 18,
  },
  sentimentPreview: {
    backgroundColor: colors.lavender,
    borderRadius: 14,
    padding: 12,
    gap: 4,
  },
  sentimentValue: {
    color: colors.navy,
    fontSize: 14,
    lineHeight: 20,
    fontWeight: '800',
  },
  modalRoot: {
    flex: 1,
    justifyContent: 'center',
    padding: 20,
  },
  modalBackdrop: {
    ...StyleSheet.absoluteFill,
    backgroundColor: '#20251F80',
  },
  modalCard: {
    maxHeight: '78%',
    backgroundColor: colors.white,
    borderRadius: 24,
    padding: 20,
    gap: 12,
  },
  modalEyebrow: {
    color: colors.blue,
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.4,
  },
  modalTitle: {
    color: colors.navy,
    fontSize: 20,
    fontWeight: '800',
  },
  modalList: { maxHeight: 340 },
  modalListContent: { gap: 8 },
  modalOption: {
    minHeight: 46,
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    backgroundColor: colors.background,
    paddingHorizontal: 14,
    paddingVertical: 11,
    justifyContent: 'center',
  },
  modalOptionSelected: {
    borderColor: colors.blue,
    backgroundColor: '#EDF1FF',
  },
  modalOptionText: {
    color: colors.navy,
    fontSize: 14,
    fontWeight: '700',
  },
  modalOptionTextSelected: {
    color: colors.blue,
  },
});
