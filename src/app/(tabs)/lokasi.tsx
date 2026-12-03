import { Redirect } from 'expo-router';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';

import { ActionButton } from '../../components/ActionButton';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { NoticeModal } from '../../components/NoticeModal';
import { Text } from '../../components/Text';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { routeRedirectForRole } from '../../core/navigation';
import {
  type CourseLabSettings,
  type LabLocation,
  archiveLabLocation,
  listLabCourses,
  saveCourseLabSettings,
  saveLabLocation,
  watchAslabCourses,
  watchCourseLabSettings,
  watchLabLocations,
  watchLabManagers,
} from '../../features/assistant/lab-locations';
import { labCsvHeaders, parseLabRow } from '../../features/assistant/lab-csv';
import { labHasName, normalizeLabName } from '../../features/assistant/lab-location-policy';
import { useAuth } from '../../features/auth/AuthProvider';
import { CsvImport } from '../../features/imports/CsvImport';
import { getPracticumRepository } from '../../features/practicum/client';
import { initialsFor } from '../../features/practicum/profile-view';
import { ScreenHeader } from '../../features/practitioner/components/ScreenHeader';
import { colors, spacing } from '../../theme/tokens';

type LabFilter = 'all' | 'linked' | 'archived';

function LabFolder({ children, archived = false }: { children: ReactNode; archived?: boolean }) {
  return (
    <View style={styles.folderShell}>
      <View pointerEvents="none" accessible={false} style={styles.folderTab} />
      <View style={[styles.card, archived && styles.archivedCard]}>{children}</View>
    </View>
  );
}

export default function LabLocationsRoute() {
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'aslab');
  if (redirect) return <Redirect href={redirect} />;
  if (!profile) return <Redirect href="/" />;
  return <LabLocations key={profile.uid} uid={profile.uid} name={profile.name} />;
}

function LabLocations({ uid, name: profileName }: { uid: string; name: string }) {
  const onScroll = useTabBarScroll();
  const insets = useSafeAreaInsets();
  const tabBarHeight = 74 + insets.bottom;
  const [locations, setLocations] = useState<LabLocation[]>([]);
  const [courses, setCourses] = useState<string[]>([]);
  const [courseName, setCourseName] = useState('');
  const [settings, setSettings] = useState<CourseLabSettings | null>(null);
  const [settingsCourseLoaded, setSettingsCourseLoaded] = useState('');
  const [managers, setManagers] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<LabFilter>('all');
  const [showCsvImport, setShowCsvImport] = useState(false);

  // Add / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<LabLocation | null>(null);
  const [name, setName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [radiusMeters, setRadiusMeters] = useState('100');
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState('');
  const [formError, setFormError] = useState('');

  // Course tolerance & feedback state
  const [graceMinutes, setGraceMinutes] = useState('');
  const [graceSavedNote, setGraceSavedNote] = useState('');
  const [archiveTarget, setArchiveTarget] = useState<LabLocation | null>(null);
  const [archiveImpact, setArchiveImpact] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const autoLinking = useRef(new Set<string>());

  const selectedCourse = courses.includes(courseName) ? courseName : courses[0] ?? '';
  const activeSettings = settings?.courseName === selectedCourse ? settings : null;

  useEffect(
    () => watchLabLocations(setLocations, (e) => setNotice({ title: 'Gagal Memuat Lab', message: e.message })),
    [],
  );
  useEffect(
    () => watchLabManagers(setManagers, (e) => setNotice({ title: 'Gagal Memuat Pengelola Lab', message: e.message })),
    [],
  );
  useEffect(
    () => watchAslabCourses(uid, setCourses, (e) => setNotice({ title: 'Gagal Memuat Cakupan', message: e.message })),
    [uid],
  );
  useEffect(() => {
    if (!selectedCourse) return;
    return watchCourseLabSettings(
      selectedCourse,
      (value) => {
        setSettings(value);
        setSettingsCourseLoaded(selectedCourse);
        setGraceMinutes(value?.graceMinutes == null ? '' : String(value.graceMinutes));
      },
      (e) => setNotice({ title: 'Gagal Memuat Pengaturan', message: e.message }),
    );
  }, [selectedCourse]);

  // Auto-link newly created labs owned by the selected course if not yet recorded in courseLabSettings.
  useEffect(() => {
    if (!selectedCourse || settingsCourseLoaded !== selectedCourse) return;
    const legacyLinked = locations
      .filter((item) => item.legacyCourseName === selectedCourse)
      .map((item) => item.id);
    const linkedIds = new Set(activeSettings?.labIds ?? legacyLinked);
    const formerIds = new Set(activeSettings?.formerLabIds ?? []);
    const ownedUnlinked = locations.filter(
      (item) =>
        !item.archivedAt &&
        (managers[item.id] || item.legacyCourseName) === selectedCourse &&
        !linkedIds.has(item.id) &&
        !formerIds.has(item.id),
    );
    for (const lab of ownedUnlinked) {
      const key = `${selectedCourse}:${lab.id}`;
      if (autoLinking.current.has(key)) continue;
      autoLinking.current.add(key);
      void saveCourseLabSettings(selectedCourse, { labId: lab.id, linked: true })
        .catch((cause) =>
          setNotice({
            title: 'Tautan Lab Gagal',
            message: cause instanceof Error ? cause.message : 'Lab gagal ditambahkan ke cakupan mata kuliah.',
          }),
        )
        .finally(() => autoLinking.current.delete(key));
    }
  }, [selectedCourse, settingsCourseLoaded, activeSettings, locations, managers]);

  function isLinkedToSelected(item: LabLocation): boolean {
    if (!selectedCourse || item.archivedAt) return false;
    if (activeSettings) return activeSettings.labIds.includes(item.id);
    return item.legacyCourseName === selectedCourse;
  }

  const counts = useMemo(() => {
    let active = 0;
    let linked = 0;
    let archived = 0;
    for (const item of locations) {
      if (item.archivedAt) {
        archived += 1;
      } else {
        active += 1;
        if (
          selectedCourse &&
          (activeSettings
            ? activeSettings.labIds.includes(item.id)
            : item.legacyCourseName === selectedCourse)
        ) {
          linked += 1;
        }
      }
    }
    return { active, linked, archived };
  }, [locations, selectedCourse, activeSettings]);

  const filteredLocations = useMemo(() => {
    if (filter === 'archived') return locations.filter((item) => Boolean(item.archivedAt));
    if (filter === 'linked') {
      return locations.filter(
        (item) =>
          !item.archivedAt &&
          Boolean(selectedCourse) &&
          (activeSettings
            ? activeSettings.labIds.includes(item.id)
            : item.legacyCourseName === selectedCourse),
      );
    }
    return locations.filter((item) => !item.archivedAt);
  }, [locations, filter, selectedCourse, activeSettings]);

  function changeCourse(course: string) {
    setCourseName(course);
    setGraceMinutes('');
    setGraceSavedNote('');
  }

  function openCreateModal() {
    setEditing(null);
    setName('');
    setLatitude('');
    setLongitude('');
    setRadiusMeters('100');
    setBuilding('');
    setFloor('');
    setFormError('');
    setFormOpen(true);
  }

  function openEditModal(item: LabLocation) {
    setEditing(item);
    setName(item.name ?? '');
    setLatitude(item.latitude == null ? '' : String(item.latitude));
    setLongitude(item.longitude == null ? '' : String(item.longitude));
    setRadiusMeters(item.radiusMeters == null ? '100' : String(item.radiusMeters));
    setBuilding(item.building ?? '');
    setFloor(item.floor == null ? '' : String(item.floor));
    setFormError('');
    setFormOpen(true);
  }

  function closeFormModal() {
    if (busy) return;
    setFormOpen(false);
    setEditing(null);
    setFormError('');
  }

  async function submitLabForm() {
    if (!courses.includes(selectedCourse)) {
      setFormError('Pilih mata kuliah dalam cakupan penugasanmu terlebih dahulu.');
      return;
    }
    if (busy) return;
    if (!latitude.trim() || !longitude.trim() || !radiusMeters.trim()) {
      setFormError('Latitude, longitude, dan radius wajib diisi.');
      return;
    }
    setBusy(true);
    setFormError('');
    try {
      await saveLabLocation(
        {
          name,
          latitude: Number(latitude),
          longitude: Number(longitude),
          radiusMeters: Number(radiusMeters),
          building,
          floor: floor.trim() ? Number(floor) : null,
          plusCode: editing?.plusCode ?? '',
        },
        selectedCourse,
        editing?.id,
      );
      setFormOpen(false);
      setEditing(null);
    } catch (e) {
      setFormError(e instanceof Error ? e.message : 'Lokasi gagal disimpan.');
    } finally {
      setBusy(false);
    }
  }

  async function updateSettings(change: { graceMinutes: number } | { labId: string; linked: boolean }) {
    if (busy || !selectedCourse) return;
    setBusy(true);
    setGraceSavedNote('');
    try {
      await saveCourseLabSettings(selectedCourse, change);
      if ('graceMinutes' in change) {
        setGraceSavedNote(
          change.graceMinutes === 0
            ? `Toleransi ${selectedCourse} disimpan: 0 menit (tanpa toleransi).`
            : `Toleransi ${selectedCourse} disimpan: ${change.graceMinutes} menit.`,
        );
      }
    } catch (cause) {
      setNotice({
        title: 'Pengaturan Gagal Disimpan',
        message: cause instanceof Error ? cause.message : 'Pengaturan mata kuliah gagal disimpan.',
      });
    } finally {
      setBusy(false);
    }
  }

  function saveGrace() {
    if (!graceMinutes.trim()) {
      setNotice({
        title: 'Toleransi Belum Diisi',
        message: 'Isi toleransi dalam menit bulat. Gunakan 0 jika tidak ada toleransi keterlambatan.',
      });
      return;
    }
    void updateSettings({ graceMinutes: Number(graceMinutes) });
  }

  async function previewArchive(item: LabLocation) {
    if (busy) return;
    setBusy(true);
    try {
      const repo = getPracticumRepository();
      const linkedCourses = await listLabCourses(item);
      if (linkedCourses.some((course) => !courses.includes(course))) {
        setNotice({
          title: 'Tidak Dapat Diarsipkan',
          message:
            'Lab ini masih dipakai oleh mata kuliah di luar cakupanmu. Koordinasikan pengarsipan dengan Aslab terkait.',
        });
        return;
      }
      const classes = await repo.listClassesForAslab(linkedCourses);
      const schedules = (await Promise.all(classes.map((course) => repo.listSchedules(course.id)))).flat();
      setArchiveImpact(
        schedules.filter(
          (schedule) =>
            !schedule.archivedAt &&
            schedule.endAt.toMillis() > Date.now() &&
            (schedule.labId ? schedule.labId === item.id : labHasName(item, schedule.location)),
        ).length,
      );
      setArchiveTarget(item);
    } catch (cause) {
      setNotice({
        title: 'Gagal Memeriksa Jadwal',
        message: cause instanceof Error ? cause.message : 'Jadwal terkait gagal diperiksa.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.page}>
      <ScreenHeader
        title="Laboratorium"
        subtitle="Kelola lab bersama, radius presensi, dan toleransi per mata kuliah."
        roleLabel="Aslab"
        greeting={profileName}
        initials={initialsFor(profileName)}
      />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.content, { paddingBottom: tabBarHeight + spacing.xl }]}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <Text style={styles.sectionLabel}>PENGATURAN MATA KULIAH</Text>
        <LabFolder>
          <Text style={styles.heading}>Mata kuliah & toleransi</Text>
          <Text style={styles.muted}>Pilih mata kuliah untuk mengatur toleransi dan lab yang tertaut.</Text>
          {courses.length === 0 ? (
            <Text style={styles.muted}>
              Cakupan mata kuliah Aslab belum diatur di Firestore. Hubungi pengelola untuk menambahkan
              cakupanmu.
            </Text>
          ) : (
            <View style={styles.courseRow}>
              {courses.map((course) => {
                const active = course === selectedCourse;
                return (
                  <Pressable
                    key={course}
                    disabled={busy || importBusy}
                    onPress={() => changeCourse(course)}
                    accessibilityRole="button"
                    accessibilityState={{ selected: active }}
                    style={[styles.courseChip, active && styles.courseChipActive]}
                  >
                    <Text style={[styles.courseChipText, active && styles.courseChipTextActive]}>
                      {course}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}

          {!!selectedCourse && (
            <View style={styles.graceBox}>
              <Text style={styles.graceTitle}>Toleransi keterlambatan</Text>
              <Text style={styles.selectedCourse}>{selectedCourse}</Text>
              <Text style={styles.muted}>
                Berlaku khusus untuk mata kuliah ini meski berbagi lab fisik yang sama (isi 0 jika
                tanpa toleransi).
              </Text>
              <View style={styles.graceRow}>
                <View style={styles.graceInputWrap}>
                  <View style={styles.graceInputField}>
                  <TextInput
                    accessibilityLabel="Toleransi mata kuliah (menit)"
                    value={graceMinutes}
                    onChangeText={(value) => {
                      setGraceMinutes(value);
                      setGraceSavedNote('');
                    }}
                    keyboardType="number-pad"
                    placeholder="Contoh: 10"
                    placeholderTextColor={colors.muted}
                    editable={!busy && !importBusy}
                    style={[styles.input, styles.graceInput]}
                  />
                  <Text style={styles.inputUnit}>menit</Text>
                  </View>
                </View>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy || importBusy || !selectedCourse}
                  onPress={saveGrace}
                  style={({ pressed }) => [
                    styles.graceSaveBtn,
                    (busy || importBusy) && styles.disabled,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.graceSaveText}>Simpan</Text>
                </Pressable>
              </View>
              {!!graceSavedNote && (
                <View style={styles.successBanner}>
                  <Text style={styles.successText}>{graceSavedNote}</Text>
                </View>
              )}
            </View>
          )}
        </LabFolder>

        <View style={styles.quickActions}>
          <Pressable
            accessibilityRole="button"
            disabled={busy || importBusy || !selectedCourse}
            onPress={openCreateModal}
            style={({ pressed }) => [
              styles.primaryAction,
              (busy || importBusy || !selectedCourse) && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.primaryActionText}>+ Tambah Lab Fisik</Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            disabled={!selectedCourse}
            onPress={() => setShowCsvImport((open) => !open)}
            style={({ pressed }) => [
              styles.limeAction,
              !selectedCourse && styles.disabled,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.limeActionText}>
              {showCsvImport ? 'Tutup Unggah CSV' : 'Unggah CSV Lab'}
            </Text>
          </Pressable>
        </View>

        {showCsvImport && selectedCourse ? (
          <LabFolder>
            <CsvImport
              key={selectedCourse}
              title={`Unggah Bulk Lab · ${selectedCourse}`}
              filename="template-lab-techlab.csv"
              headers={labCsvHeaders}
              sampleRow={['Lab Informatika E', 'Gedung E FSM UNDIP', '2', '-7.0482375', '110.440765625', '100', '6P4GXC2R+P82']}
              onBusyChange={setImportBusy}
              validate={parseLabRow}
              identity={(lab) => normalizeLabName(lab.name)}
              save={async (lab) => {
                await saveLabLocation(lab, selectedCourse, undefined, true);
                return 'Lab tersimpan atau sudah tertaut ke mata kuliah ini.';
              }}
            />
          </LabFolder>
        ) : null}

        <Text style={styles.sectionLabel}>KATALOG LABORATORIUM FISIK</Text>
        <View style={styles.filterRow}>
          <FilterChip
            label={`Semua Aktif (${counts.active})`}
            selected={filter === 'all'}
            onPress={() => setFilter('all')}
          />
          {!!selectedCourse && (
            <FilterChip
              label={`Tertaut (${counts.linked})`}
              selected={filter === 'linked'}
              onPress={() => setFilter('linked')}
            />
          )}
          {counts.archived > 0 && (
            <FilterChip
              label={`Arsip (${counts.archived})`}
              selected={filter === 'archived'}
              onPress={() => setFilter('archived')}
            />
          )}
        </View>

        {filteredLocations.map((item) => {
          const linked = isLinkedToSelected(item);
          const ownerCourse = managers[item.id] || item.legacyCourseName;
          const canManage = ownerCourse ? courses.includes(ownerCourse) : courses.length > 0;
          const archived = Boolean(item.archivedAt);

          return (
            <LabFolder key={item.id} archived={archived}>
              <View style={styles.labHeader}>
                <View style={styles.labTitleWrap}>
                  <Text style={styles.heading}>{item.name}</Text>
                  <Text style={styles.muted}>
                    {item.building}
                    {item.floor == null ? '' : ` · Lantai ${item.floor}`}
                  </Text>
                </View>
                <View
                  style={[
                    styles.statusBadge,
                    archived
                      ? styles.badgeArchived
                      : linked
                        ? styles.badgeLinked
                        : styles.badgeShared,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusBadgeText,
                      archived
                        ? styles.badgeArchivedText
                        : linked
                          ? styles.badgeLinkedText
                          : styles.badgeSharedText,
                    ]}
                  >
                    {archived ? 'Diarsipkan' : linked ? 'Tertaut' : 'Lab Bersama'}
                  </Text>
                </View>
              </View>

              <View style={styles.metaRow}>
                <View style={styles.metaPill}>
                  <Text style={styles.metaPillText}>Radius {item.radiusMeters} m</Text>
                </View>
                <View style={styles.metaPill}>
                  <Text style={styles.metaPillText}>
                    {item.latitude.toFixed(5)}, {item.longitude.toFixed(5)}
                  </Text>
                </View>
              </View>

              {ownerCourse ? (
                <Text style={styles.ownerNote}>Pengelola fisik: {ownerCourse}</Text>
              ) : (
                <Text style={styles.ownerNote}>Pengelola fisik: Lab bersama kampus</Text>
              )}

              {!archived && (
                <View style={styles.labActions}>
                  {!!selectedCourse && (
                    <Pressable
                      accessibilityRole="button"
                      disabled={busy || importBusy}
                      onPress={() => void updateSettings({ labId: item.id, linked: !linked })}
                      style={({ pressed }) => [
                        linked ? styles.unlinkBtn : styles.linkBtn,
                        (busy || importBusy) && styles.disabled,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={linked ? styles.unlinkBtnText : styles.linkBtnText}>
                        {linked ? `Lepas dari ${selectedCourse}` : `Tautkan ke ${selectedCourse}`}
                      </Text>
                    </Pressable>
                  )}
                  {canManage && (
                    <View style={styles.manageRow}>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy || importBusy}
                        onPress={() => openEditModal(item)}
                        style={({ pressed }) => [
                          styles.editBtn,
                          (busy || importBusy) && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.editBtnText}>Ubah Lab</Text>
                      </Pressable>
                      <Pressable
                        accessibilityRole="button"
                        disabled={busy || importBusy}
                        onPress={() => void previewArchive(item)}
                        style={({ pressed }) => [
                          styles.deleteBtn,
                          (busy || importBusy) && styles.disabled,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Text style={styles.deleteBtnText}>Arsipkan</Text>
                      </Pressable>
                    </View>
                  )}
                </View>
              )}
            </LabFolder>
          );
        })}

        {filteredLocations.length === 0 && (
          <View style={styles.card}>
            <Text style={styles.muted}>
              {filter === 'linked'
                ? `Belum ada lab yang tertaut ke ${selectedCourse || 'mata kuliah ini'}. Buka tab "Semua Aktif" untuk menautkan lab bersama atau tambah lab baru.`
                : filter === 'archived'
                  ? 'Tidak ada lokasi laboratorium yang diarsipkan.'
                  : 'Belum ada lokasi laboratorium tersimpan.'}
            </Text>
          </View>
        )}
      </ScrollView>

      <Modal
        visible={formOpen}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={closeFormModal}
      >
        <SafeAreaView style={styles.modalScreen}>
          <View style={styles.modalHeader}>
            <Pressable
              accessibilityRole="button"
              onPress={closeFormModal}
              style={({ pressed }) => [styles.backButton, pressed && styles.pressed]}
            >
              <Text style={styles.backButtonText}>‹ Kembali</Text>
            </Pressable>
            <Text style={styles.modalEyebrow}>LABORATORIUM FISIK</Text>
            <Text style={styles.modalTitle}>
              {editing ? 'Ubah Lokasi Laboratorium' : 'Tambah Lokasi Laboratorium'}
            </Text>
            <Text style={styles.muted}>
              {editing
                ? 'Perbarui nama, gedung, koordinat, atau radius validasi presensi lab ini.'
                : `Lab baru akan tersimpan di katalog dan otomatis tertaut ke ${selectedCourse}.`}
            </Text>
          </View>

          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.modalContent}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
          >
            <View style={styles.card}>
              <Field
                label="Nama laboratorium"
                value={name}
                onChangeText={setName}
                placeholder="Contoh: Lab Informatika B"
              />
              <Field
                label="Gedung"
                value={building}
                onChangeText={setBuilding}
                placeholder="Contoh: Gedung E FSM UNDIP"
              />
              <View style={styles.row}>
                <Field
                  label="Latitude"
                  value={latitude}
                  onChangeText={setLatitude}
                  keyboardType="decimal-pad"
                  placeholder="-7.0482375"
                />
                <Field
                  label="Longitude"
                  value={longitude}
                  onChangeText={setLongitude}
                  keyboardType="decimal-pad"
                  placeholder="110.4407656"
                />
              </View>
              <View style={styles.row}>
                <Field
                  label="Radius presensi (meter)"
                  value={radiusMeters}
                  onChangeText={setRadiusMeters}
                  keyboardType="decimal-pad"
                  placeholder="100"
                />
                <Field
                  label="Lantai (opsional)"
                  value={floor}
                  onChangeText={setFloor}
                  keyboardType="number-pad"
                  placeholder="2"
                />
              </View>
              {!!formError && (
                <View style={styles.errorBanner}>
                  <Text accessibilityRole="alert" style={styles.errorText}>
                    {formError}
                  </Text>
                </View>
              )}
            </View>
          </ScrollView>

          <View style={styles.modalFooter}>
            <ActionButton
              title={busy ? 'Menyimpan…' : editing ? 'Simpan Perubahan' : 'Simpan Lokasi'}
              busy={busy}
              disabled={busy || !selectedCourse}
              onPress={() => void submitLabForm()}
            />
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={closeFormModal}
              style={({ pressed }) => [styles.cancelLink, pressed && styles.pressed]}
            >
              <Text style={styles.cancelLinkText}>Batal</Text>
            </Pressable>
          </View>
        </SafeAreaView>
      </Modal>

      <ConfirmationModal
        visible={archiveTarget !== null}
        title="Arsipkan lokasi laboratorium?"
        description={
          archiveTarget
            ? `${archiveTarget.name} dipakai oleh ${archiveImpact ?? 0} jadwal yang masih berlangsung atau akan datang. Jadwal tersebut tetap menyimpan lokasinya. Lab ini tidak lagi muncul sebagai pilihan baru atau marker Maps.`
            : ''
        }
        confirmLabel={busy ? 'Mengarsipkan…' : 'Arsipkan lokasi'}
        confirmDanger
        eyebrow="KONFIRMASI ARSIP"
        confirmTestID="confirm-delete-lab-location"
        cancelTestID="cancel-delete-lab-location"
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (!archiveTarget || busy) return;
          const target = archiveTarget;
          setBusy(true);
          void archiveLabLocation(target.id)
            .then(() => {
              if (editing?.id === target.id) {
                setFormOpen(false);
                setEditing(null);
              }
              setArchiveTarget(null);
            })
            .catch((e) => {
              setArchiveTarget(null);
              setNotice({
                title: 'Gagal Mengarsipkan Lab',
                message: e instanceof Error ? e.message : 'Lokasi gagal diarsipkan.',
              });
            })
            .finally(() => setBusy(false));
        }}
      />

      <NoticeModal
        visible={notice !== null}
        eyebrow="LABORATORIUM"
        title={notice?.title ?? 'Perhatian'}
        message={notice?.message ?? ''}
        tone="danger"
        onClose={() => setNotice(null)}
      />
    </View>
  );
}

function FilterChip({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={onPress}
      style={[styles.filterChip, selected && styles.filterChipSelected]}
    >
      <Text style={[styles.filterChipText, selected && styles.filterChipTextSelected]}>{label}</Text>
    </Pressable>
  );
}

function Field(props: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  placeholder?: string;
  keyboardType?: 'decimal-pad' | 'number-pad';
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{props.label}</Text>
      <TextInput
        accessibilityLabel={props.label}
        value={props.value}
        onChangeText={props.onChangeText}
        placeholder={props.placeholder}
        placeholderTextColor={colors.muted}
        keyboardType={props.keyboardType}
        style={styles.input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  folderShell: { position: 'relative', marginTop: 8, paddingTop: 7 },
  folderTab: { position: 'absolute', top: 0, left: 18, width: 88, height: 17, borderTopLeftRadius: 10, borderTopRightRadius: 10, backgroundColor: '#D9F58A' },
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: 16,
    paddingBottom: 40,
    gap: 16,
  },
  sectionLabel: {
    color: colors.muted,
    fontSize: 11,
    lineHeight: 17,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 10,
    marginLeft: 2,
  },
  card: {
    backgroundColor: colors.white,
    padding: 20,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 12,
  },
  archivedCard: {
    opacity: 0.78,
  },
  heading: { color: colors.navy, fontWeight: '800', fontSize: 18, lineHeight: 25 },
  muted: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  courseRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  courseChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.background,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  courseChipActive: {
    backgroundColor: colors.blue,
    borderColor: colors.blue,
  },
  courseChipText: { color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  courseChipTextActive: { color: colors.white },

  graceBox: {
    borderTopWidth: 1,
    borderTopColor: colors.line,
    paddingTop: 12,
    gap: 8,
  },
  graceTitle: { color: colors.navy, fontSize: 14, lineHeight: 21, fontWeight: '800' },
  selectedCourse: { color: colors.blue, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  graceInputField: { flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: colors.line, borderRadius: 12, backgroundColor: colors.background, paddingRight: 12, minHeight: 48 },
  graceInput: { flex: 1, minWidth: 0, borderWidth: 0, backgroundColor: 'transparent' },
  inputUnit: { color: colors.muted, fontSize: 12 },
  graceRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  graceInputWrap: { flex: 1 },
  graceSaveBtn: {
    backgroundColor: colors.lime,
    borderWidth: 1,
    borderColor: '#CFE685',
    borderRadius: 12,
    paddingHorizontal: 18,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  graceSaveText: { color: colors.navy, fontSize: 14, fontWeight: '800' },

  quickActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  primaryAction: {
    flexGrow: 1,
    flexBasis: 150,
    backgroundColor: colors.blue,
    borderRadius: 16,
    minHeight: 50,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryActionText: { color: colors.white, fontSize: 13, lineHeight: 19, textAlign: 'center', fontWeight: '800' },
  limeAction: {
    flexGrow: 1,
    flexBasis: 150,
    backgroundColor: colors.lime,
    borderWidth: 1,
    borderColor: '#CFE685',
    borderRadius: 16,
    minHeight: 50,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
  limeActionText: { color: colors.navy, fontSize: 13, lineHeight: 19, textAlign: 'center', fontWeight: '800' },

  filterRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  filterChip: {
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.white,
    paddingHorizontal: 13,
    paddingVertical: 7,
  },
  filterChipSelected: {
    backgroundColor: colors.navy,
    borderColor: colors.navy,
  },
  filterChipText: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  filterChipTextSelected: { color: colors.white },

  labHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  labTitleWrap: { flexGrow: 1, flexShrink: 1, flexBasis: '60%', minWidth: 0, gap: 4 },
  statusBadge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeLinked: { backgroundColor: colors.lime },
  badgeShared: { backgroundColor: colors.paleBlue },
  badgeArchived: { backgroundColor: '#FCE8E8' },
  statusBadgeText: { fontSize: 11, lineHeight: 16, fontWeight: '800' },
  badgeLinkedText: { color: colors.navy },
  badgeSharedText: { color: colors.blue },
  badgeArchivedText: { color: colors.danger },

  metaRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  metaPill: {
    backgroundColor: colors.background,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  metaPillText: { color: colors.navy, fontSize: 12, lineHeight: 18, fontWeight: '700' },
  ownerNote: { color: colors.muted, fontSize: 12, lineHeight: 18 },

  labActions: { gap: 10, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.line },
  linkBtn: {
    backgroundColor: colors.blue,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
  },
  linkBtnText: { color: colors.white, fontSize: 13, fontWeight: '800' },
  unlinkBtn: {
    backgroundColor: '#EFF2F6',
    borderWidth: 1,
    borderColor: '#D5DCE6',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    alignItems: 'center',
  },
  unlinkBtnText: { color: colors.navy, fontSize: 13, fontWeight: '700' },
  manageRow: { flexDirection: 'row', gap: 8 },
  editBtn: {
    flex: 1,
    backgroundColor: colors.lime,
    borderWidth: 1,
    borderColor: '#CFE685',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  editBtnText: { color: colors.navy, fontSize: 13, fontWeight: '800' },
  deleteBtn: {
    flex: 1,
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#F5C2C2',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: 'center',
  },
  deleteBtnText: { color: colors.danger, fontSize: 13, fontWeight: '800' },

  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  field: { flex: 1, gap: 6 },
  label: { color: colors.navy, fontSize: 12, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: colors.navy,
    backgroundColor: colors.background,
    fontSize: 14,
  },
  successBanner: {
    backgroundColor: '#F0F9F1',
    borderWidth: 1,
    borderColor: '#CBE6CE',
    borderRadius: 12,
    padding: 10,
  },
  successText: { color: colors.success, fontSize: 12, fontWeight: '700' },
  errorBanner: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: 12,
    padding: 12,
  },
  errorText: { color: colors.danger, fontSize: 13 },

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
  modalTitle: { color: colors.navy, fontSize: 21, fontWeight: '800' },
  modalContent: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: 20,
    paddingBottom: 32,
  },
  modalFooter: {
    backgroundColor: colors.white,
    borderTopWidth: 1,
    borderTopColor: colors.line,
    padding: 16,
    gap: 8,
  },
  cancelLink: { alignItems: 'center', paddingVertical: spacing.sm },
  cancelLinkText: { color: colors.muted, fontSize: 14, fontWeight: '700' },

  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.78 },
});
