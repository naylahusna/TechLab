import { Redirect, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { Text } from '../../components/Text';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { routeRedirectForRole } from '../../core/navigation';
import { useAuth } from '../../features/auth/AuthProvider';
import {
  type CourseLabSettings, type LabLocation, archiveLabLocation, listLabCourses, saveCourseLabSettings,
  saveLabLocation, watchAslabCourses, watchCourseLabSettings, watchLabLocations, watchLabManagers,
} from '../../features/assistant/lab-locations';
import { ScreenHeader } from '../../features/practitioner/components/ScreenHeader';
import { CsvImport } from '../../features/imports/CsvImport';
import { labCsvHeaders, parseLabRow } from '../../features/assistant/lab-csv';
import { labHasName, normalizeLabName } from '../../features/assistant/lab-location-policy';
import { getPracticumRepository } from '../../features/practicum/client';
import { initialsFor } from '../../features/practicum/profile-view';
import { colors } from '../../theme/tokens';

export default function LabLocationsRoute() {
  const { profile } = useAuth();
  const redirect = routeRedirectForRole(profile?.role, 'aslab');
  if (redirect) return <Redirect href={redirect} />;
  if (!profile) return <Redirect href="/" />;
  return <LabLocations key={profile.uid} uid={profile.uid} name={profile.name} />;
}

function LabLocations({ uid, name: profileName }: { uid: string; name: string }) {
  const router = useRouter();
  const [locations, setLocations] = useState<LabLocation[]>([]);
  const [courses, setCourses] = useState<string[]>([]);
  const [courseName, setCourseName] = useState('');
  const [settings, setSettings] = useState<CourseLabSettings | null>(null);
  const [settingsCourseLoaded, setSettingsCourseLoaded] = useState('');
  const [managers, setManagers] = useState<Record<string, string>>({});
  const [editing, setEditing] = useState<LabLocation | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<LabLocation | null>(null);
  const [archiveImpact, setArchiveImpact] = useState<number | null>(null);
  const [name, setName] = useState('');
  const [latitude, setLatitude] = useState('');
  const [longitude, setLongitude] = useState('');
  const [radius, setRadius] = useState('100');
  const [graceMinutes, setGraceMinutes] = useState('');
  const [building, setBuilding] = useState('');
  const [floor, setFloor] = useState('');
  const [busy, setBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [error, setError] = useState('');
  const autoLinking = useRef(new Set<string>());

  const selectedCourse = courses.includes(courseName) ? courseName : courses[0] ?? '';
  const activeSettings = settings?.courseName === selectedCourse ? settings : null;
  const visibleLocations = locations.filter((item) => activeSettings?.labIds.includes(item.id)
    || (managers[item.id] || item.legacyCourseName) === selectedCourse);
  useEffect(() => watchLabLocations(setLocations, (e) => setError(e.message)), []);
  useEffect(() => watchLabManagers(setManagers, (e) => setError(e.message)), []);
  useEffect(() => watchAslabCourses(uid, setCourses, (e) => setError(e.message)), [uid]);
  useEffect(() => {
    if (!selectedCourse) return;
    return watchCourseLabSettings(selectedCourse, (value) => {
      setSettings(value);
      setSettingsCourseLoaded(selectedCourse);
      setGraceMinutes(value?.graceMinutes == null ? '' : String(value.graceMinutes));
    }, (e) => setError(e.message));
  }, [selectedCourse]);

  function changeCourse(course: string) {
    setCourseName(course);
    setGraceMinutes('');
  }

  async function updateSettings(change: { graceMinutes: number } | { labId: string; linked: boolean }) {
    if (busy || !selectedCourse) return;
    setBusy(true);
    setError('');
    try {
      await saveCourseLabSettings(selectedCourse, change);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Pengaturan mata kuliah gagal disimpan.');
    } finally {
      setBusy(false);
    }
  }

  function saveGrace() {
    if (!graceMinutes.trim()) {
      setError('Isi toleransi dalam menit. Gunakan 0 jika tidak ada toleransi.');
      return;
    }
    void updateSettings({ graceMinutes: Number(graceMinutes) });
  }

  useEffect(() => {
    if (!selectedCourse || settingsCourseLoaded !== selectedCourse) return;
    const legacyLinked = locations.filter((item) => item.legacyCourseName === selectedCourse).map((item) => item.id);
    const linkedIds = new Set(activeSettings?.labIds ?? legacyLinked);
    const ownedUnlinked = locations.filter((item) => !item.archivedAt
      && (managers[item.id] || item.legacyCourseName) === selectedCourse
      && !linkedIds.has(item.id));
    for (const lab of ownedUnlinked) {
      const key = `${selectedCourse}:${lab.id}`;
      if (autoLinking.current.has(key)) continue;
      autoLinking.current.add(key);
      void saveCourseLabSettings(selectedCourse, { labId: lab.id, linked: true })
        .catch((cause) => setError(cause instanceof Error ? cause.message : 'Lab gagal ditambahkan ke cakupan mata kuliah.'))
        .finally(() => autoLinking.current.delete(key));
    }
  }, [selectedCourse, settingsCourseLoaded, activeSettings, locations, managers]);

  function reset() {
    setEditing(null);
    setName('');
    setLatitude('');
    setLongitude('');
    setRadius('100');
    setBuilding('');
    setFloor('');
  }

  function edit(item: LabLocation) {
    setEditing(item);
    setName(item.name);
    setLatitude(String(item.latitude));
    setLongitude(String(item.longitude));
    setRadius(String(item.radiusMeters));
    setBuilding(item.building);
    setFloor(item.floor == null ? '' : String(item.floor));
  }

  const submit = async () => {
    if (!courses.includes(selectedCourse)) {
      setError('Pilih mata kuliah dalam cakupan penugasanmu.'); return;
    }
    if (busy) return;
    if (!latitude.trim() || !longitude.trim() || !radius.trim()) {
      setError('Latitude, longitude, dan radius wajib diisi.'); return;
    }
    setBusy(true); setError('');
    try {
      await saveLabLocation({
        name, latitude: Number(latitude), longitude: Number(longitude),
        radiusMeters: Number(radius), building,
        floor: floor.trim() ? Number(floor) : null, plusCode: editing?.plusCode ?? '',
      }, selectedCourse, editing?.id);
      reset();
    } catch (e) { setError(e instanceof Error ? e.message : 'Lokasi gagal disimpan.'); }
    finally { setBusy(false); }
  };
  async function previewArchive(item: LabLocation) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const repo = getPracticumRepository();
      const linkedCourses = await listLabCourses(item);
      if (linkedCourses.some((course) => !courses.includes(course))) {
        setError('Lab dipakai mata kuliah di luar cakupanmu. Koordinasikan pengarsipan dengan Aslab terkait.');
        return;
      }
      const classes = await repo.listClassesForAslab(linkedCourses);
      const schedules = (await Promise.all(classes.map((course) => repo.listSchedules(course.id)))).flat();
      setArchiveImpact(schedules.filter((schedule) =>
        !schedule.archivedAt && schedule.endAt.toMillis() > Date.now()
        && (schedule.labId ? schedule.labId === item.id : labHasName(item, schedule.location))).length);
      setArchiveTarget(item);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Jadwal terkait gagal diperiksa.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={styles.page}>
      <ScreenHeader
        title="Lokasi laboratorium"
        subtitle="Kelola data dan lokasi fisik laboratorium."
        roleLabel="Aslab"
        greeting={profileName}
        initials={initialsFor(profileName)}
      />
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Kelola kelas, jadwal, peserta, dan Asprak"
          style={({ pressed }) => [styles.classNavCard, pressed && styles.pressed]}
          onPress={() => router.push('/kelola-kelas')}
        >
          <View style={styles.classNavCopy}>
            <Text style={styles.sectionEyebrow}>KELAS, JADWAL & ROSTER</Text>
            <Text style={styles.classNavTitle}>Kelola Kelas & Peserta</Text>
            <Text style={styles.classNavDesc}>
              Buat kelas praktikum, atur jadwal, masukkan praktikan, dan tugaskan Asprak.
            </Text>
          </View>
          <View style={styles.classNavPill}>
            <Text style={styles.classNavPillText}>Buka ›</Text>
          </View>
        </Pressable>

        <Text style={styles.sectionLabel}>PENGATURAN MATA KULIAH & TOLERANSI</Text>
        <View style={styles.card}>
          <Text style={styles.heading}>Mata kuliah</Text>
          <View style={styles.courseRow}>
            {courses.length === 0 && (
              <Text style={styles.muted}>Cakupan Aslab belum tersedia. Hubungi pengelola agar lab dapat ditambahkan.</Text>
            )}
            {courses.map((course) => (
              <Pressable key={course} disabled={busy || importBusy} onPress={() => changeCourse(course)}
                accessibilityRole="button"
                accessibilityState={{ selected: course === selectedCourse }}
                style={course === selectedCourse ? styles.button : styles.secondary}>
                <Text style={course === selectedCourse ? styles.buttonText : styles.secondaryText}>{course}</Text>
              </Pressable>
            ))}
          </View>
          <Field label="Toleransi mata kuliah (menit)" value={graceMinutes} onChangeText={setGraceMinutes} keyboardType="number-pad" placeholder="Isi toleransi" />
          <Pressable disabled={busy || !selectedCourse} onPress={saveGrace} style={styles.secondary}>
            <Text style={styles.secondaryText}>Simpan toleransi</Text>
          </Pressable>
        </View>

        <Text style={styles.sectionLabel}>KELOLA LOKASI LAB FISIK</Text>
        <View style={styles.card}>
          <Text style={styles.heading}>{editing ? 'Ubah lokasi fisik' : 'Tambah lokasi fisik'}</Text>
          <Field label="Nama lab" value={name} onChangeText={setName} placeholder="Lab Informatika B" />
          <Field label="Gedung" value={building} onChangeText={setBuilding} placeholder="Gedung E FSM UNDIP" />
          <View style={styles.row}>
            <Field label="Latitude" value={latitude} onChangeText={setLatitude} keyboardType="decimal-pad" placeholder="-7.0482375" />
            <Field label="Longitude" value={longitude} onChangeText={setLongitude} keyboardType="decimal-pad" placeholder="110.440765625" />
          </View>
          <View style={styles.row}>
            <Field label="Radius presensi (m)" value={radius} onChangeText={setRadius} keyboardType="decimal-pad" placeholder="100" />
            <Field label="Lantai (opsional)" value={floor} onChangeText={setFloor} keyboardType="number-pad" placeholder="2" />
          </View>
          {!!error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.row}>
            <Pressable disabled={busy || !selectedCourse} onPress={submit} style={styles.button}>
              <Text style={styles.buttonText}>
                {busy ? 'Menyimpan…' : editing ? 'Simpan perubahan' : 'Simpan lokasi'}
              </Text>
            </Pressable>
            {editing && (
              <Pressable onPress={reset} style={styles.secondary}>
                <Text style={styles.secondaryText}>Batal</Text>
              </Pressable>
            )}
          </View>
        </View>
        {selectedCourse && <View style={styles.card}>
          <CsvImport key={selectedCourse} title={'Unggah Lab · ' + selectedCourse}
            filename="template-lab-techlab.csv" headers={labCsvHeaders} onBusyChange={setImportBusy}
            validate={parseLabRow} identity={(lab) => normalizeLabName(lab.name)}
            save={async (lab) => {
              await saveLabLocation(lab, selectedCourse, undefined, true);
              return 'Lab tersimpan atau sudah tertaut ke mata kuliah ini.';
            }} />
        </View>}
        <Text style={styles.sectionLabel}>DAFTAR LOKASI LAB TERSIMPAN</Text>
        {visibleLocations.map((item) => {
          const linked = activeSettings?.labIds.includes(item.id)
            || (managers[item.id] || item.legacyCourseName) === selectedCourse;
          const canManage = courses.includes(managers[item.id] || item.legacyCourseName);
          return (
          <View key={item.id} style={styles.card}>
            <Text style={styles.heading}>{item.name}</Text>
              {selectedCourse && linked && <Text style={styles.muted}>Tertaut otomatis ke {selectedCourse}</Text>}
            <Text style={styles.muted}>
              {item.building}{item.floor == null ? '' : ` · Lantai ${item.floor}`}
            </Text>
            <Text style={styles.detail}>
              {item.latitude}, {item.longitude} · radius {item.radiusMeters} m
            </Text>
            <Text style={styles.detail}>
              Plus Code: {item.plusCode || 'belum diisi'} · referensi gedung
            </Text>
            {item.archivedAt ? <Text style={styles.muted}>Diarsipkan</Text> : <>
              {canManage && <View style={styles.row}>
              <Pressable disabled={busy} onPress={() => edit(item)} style={styles.secondary}>
                <Text style={styles.secondaryText}>Ubah</Text>
              </Pressable>
              <Pressable
                disabled={busy}
                onPress={() => { void previewArchive(item); }}
                style={styles.delete}
              >
                <Text style={styles.deleteText}>Arsipkan</Text>
              </Pressable>
            </View>}
            </>}
          </View>
          );
        })}
        {visibleLocations.length === 0 && <Text style={styles.muted}>Belum ada lab pada cakupan mata kuliah ini.</Text>}
      </ScrollView>
      <ConfirmationModal
        visible={archiveTarget !== null}
        title="Arsipkan lokasi laboratorium?"
        description={archiveTarget ? `${archiveTarget.name} dipakai oleh ${archiveImpact ?? 0} jadwal yang masih berlangsung atau akan datang. Jadwal tersebut tetap menyimpan lokasinya. Lab ini tidak lagi muncul sebagai pilihan baru atau marker Maps.` : ''}
        confirmLabel={busy ? 'Mengarsipkan…' : 'Arsipkan lokasi'}
        eyebrow="KONFIRMASI ARSIP"
        confirmTestID="confirm-delete-lab-location"
        cancelTestID="cancel-delete-lab-location"
        onCancel={() => setArchiveTarget(null)}
        onConfirm={() => {
          if (!archiveTarget || busy) return;
          const target = archiveTarget;
          setBusy(true); setError('');
          void archiveLabLocation(target.id)
            .then(() => {
              if (editing?.id === target.id) reset();
              setArchiveTarget(null);
            })
            .catch((e) => setError(e instanceof Error ? e.message : 'Lokasi gagal diarsipkan.'))
            .finally(() => setBusy(false));
        }}
      />
    </View>
  );
}

function Field(props: { label: string; value: string; onChangeText: (value: string) => void; placeholder?: string; keyboardType?: 'decimal-pad' | 'number-pad' }) {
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
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: { width: '100%', maxWidth: 760, alignSelf: 'center', padding: 20, paddingBottom: 40, gap: 12 },
  classNavCard: {
    backgroundColor: colors.navy,
    borderRadius: 20,
    padding: 18,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  classNavCopy: { flex: 1, gap: 4 },
  sectionEyebrow: {
    color: colors.lime,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
  },
  classNavTitle: {
    color: colors.white,
    fontSize: 18,
    fontWeight: '800',
  },
  classNavDesc: {
    color: '#D5E1FF',
    fontSize: 13,
    lineHeight: 19,
  },
  classNavPill: {
    backgroundColor: colors.lime,
    borderRadius: 999,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  classNavPillText: {
    color: colors.navy,
    fontWeight: '800',
    fontSize: 13,
  },
  pressed: { opacity: 0.85 },
  sectionLabel: {
    color: colors.muted,
    fontSize: 11,
    fontWeight: '800',
    letterSpacing: 1,
    marginTop: 6,
    marginLeft: 2,
  },
  courseRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  muted: { color: colors.muted, lineHeight: 20 },
  card: { backgroundColor: colors.white, padding: 16, borderRadius: 16, gap: 10 },
  heading: { color: colors.navy, fontWeight: '800', fontSize: 17 },
  row: { flexDirection: 'row', gap: 10, alignItems: 'center' },
  field: { flex: 1, gap: 5 },
  label: { color: colors.muted, fontSize: 12, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 10,
    paddingHorizontal: 11,
    paddingVertical: 10,
    color: colors.navy,
    backgroundColor: colors.white,
  },
  detail: { color: colors.navy, fontSize: 13 },
  button: { backgroundColor: colors.blue, borderRadius: 10, paddingHorizontal: 16, paddingVertical: 12 },
  buttonText: { color: colors.white, fontWeight: '800' },
  secondary: { alignSelf: 'flex-start', backgroundColor: colors.paleBlue, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  secondaryText: { color: colors.navy, fontWeight: '700' },
  delete: { alignSelf: 'flex-start', backgroundColor: '#FCE8E8', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10 },
  deleteText: { color: colors.danger, fontWeight: '700' },
  error: { color: colors.danger, fontSize: 13 },
});
