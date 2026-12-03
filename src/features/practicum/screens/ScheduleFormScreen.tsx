import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { resolveCourseLabs } from '../../assistant/lab-location-policy';
import {
  type CourseLabSettings, type LabLocation, saveCourseLabSettings, saveLabLocation,
  watchCourseLabSettings, watchLabLocations,
} from '../../assistant/lab-locations';

import { ActionButton } from '../../../components/ActionButton';
import { Text } from '../../../components/Text';
import { getPracticumRepository } from '../client';
import {
  formatDateInput,
  formatDefaultScheduleLabel,
  formatTimeInput,
  getScheduleDuration,
  nextDateForWeekday,
  nextDefaultScheduleDate,
  parseDateTime,
  weekdayForDate,
} from '../date-input';
import { DatePickerField } from '../components/DatePickerField';
import { OptionPickerField } from '../components/OptionPickerField';
import { PracticumField } from '../components/PracticumField';
import { PracticumHeader } from '../components/PracticumHeader';
import { ErrorState, LoadingState } from '../components/StateViews';
import { TimePickerField } from '../components/TimePickerField';
import { practicumErrorMessage } from '../errors';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';
import {
  getAvailableEndTimes,
  getAvailableStartTimes,
  getMinScheduleDate,
  validateScheduleInput,
  validateScheduleEndNotInPast,
} from '../validation';

const weekdays = [
  { label: 'Senin', value: 1 },
  { label: 'Selasa', value: 2 },
  { label: 'Rabu', value: 3 },
  { label: 'Kamis', value: 4 },
  { label: 'Jumat', value: 5 },
  { label: 'Sabtu', value: 6 },
  { label: 'Minggu', value: 0 },
];

type ScheduleFormScreenProps = {
  classId: string;
  mode: 'create' | 'edit';
  scheduleId?: string;
};

export function ScheduleFormScreen({
  classId,
  mode,
  scheduleId,
}: ScheduleFormScreenProps) {
  const router = useRouter();
  const [title, setTitle] = useState('');
  const [date, setDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [location, setLocation] = useState('');
  const [radiusDraft, setRadiusDraft] = useState<{ labId: string; value: string } | null>(null);
  const [graceDraft, setGraceDraft] = useState<{ labId: string; value: string } | null>(null);
  const [courseName, setCourseName] = useState('');
  const [courseSettings, setCourseSettings] = useState<CourseLabSettings | null>(null);
  const [courseSettingsLoaded, setCourseSettingsLoaded] = useState(false);
  const [originalLocation, setOriginalLocation] = useState('');
  const [originalLabId, setOriginalLabId] = useState<string>();
  const [rosterLabName, setRosterLabName] = useState('');
  const [defaultScheduleLabel, setDefaultScheduleLabel] = useState('');
  const [labOptions, setLabOptions] = useState<LabLocation[]>([]);
  const [labLoadError, setLabLoadError] = useState('');
  const [now, setNow] = useState(() => new Date());
  const [loading, setLoading] = useState(mode === 'edit');
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const timer = setInterval(() => {
      setNow(new Date());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    let stopLabs: (() => void) | undefined;
    let stopSettings: (() => void) | undefined;
    let failed = false;
    const fail = () => {
      if (!active) return;
      failed = true;
      setLabOptions([]);
      setLabLoadError('Lokasi lab gagal dimuat. Periksa koneksi lalu coba lagi.');
    };
    const repo = getPracticumRepository();
    void Promise.all([
      repo.getClass(classId),
      mode === 'create' ? repo.listSchedules(classId).catch(() => []) : Promise.resolve([]),
    ]).then(([course, existingSchedules]) => {
      if (!active) return;
      if (!course) return fail();
      let items: LabLocation[] | undefined;
      let settings: CourseLabSettings | null | undefined;
      setCourseName(course.courseName);
      const classDefaultLabel = formatDefaultScheduleLabel(
        course.defaultWeekday,
        course.defaultStartTime,
        course.defaultEndTime,
      );
      setDefaultScheduleLabel(classDefaultLabel ?? '');
      if (
        mode === 'create' &&
        course.defaultWeekday !== undefined &&
        course.defaultStartTime &&
        course.defaultEndTime
      ) {
        const suggestedDate = nextDefaultScheduleDate(
          course.defaultWeekday,
          course.defaultEndTime,
          existingSchedules.map((entry) => entry.startAt.toDate()),
          new Date(),
        );
        const defaultStart = course.defaultStartTime;
        const defaultEnd = course.defaultEndTime;
        setDate((current) => current || suggestedDate);
        setStartTime((current) => current || defaultStart);
        setEndTime((current) => current || defaultEnd);
        setTitle((current) => current || `Pertemuan ${existingSchedules.length + 1}`);
      }
      const refresh = () => {
        if (!active || failed || !items || settings === undefined) return;
        const resolved = resolveCourseLabs(items, course.courseName, settings?.labIds);
        setLabOptions(resolved);
        const rosterLab = course.labId ? resolved.find((lab) => lab.id === course.labId) : undefined;
        setRosterLabName(rosterLab?.name ?? '');
        if (mode === 'create' && rosterLab) {
          setLocation((current) => current || rosterLab.name);
        }
        setCourseSettings(settings);
        setCourseSettingsLoaded(true);
        setLabLoadError('');
      };
      stopSettings = watchCourseLabSettings(course.courseName, (value) => { settings = value; refresh(); }, fail);
      stopLabs = watchLabLocations((value) => { items = value; refresh(); }, fail);
    }).catch(fail);
    return () => {
      active = false;
      stopLabs?.();
      stopSettings?.();
    };
  }, [classId, mode]);

  const selectedLab = labOptions.find((lab) =>
    originalLabId && location === originalLocation && lab.id === originalLabId
      ? true
      : lab.name === location,
  );
  const radiusMeters = selectedLab
    ? (radiusDraft?.labId === selectedLab.id ? radiusDraft.value : String(selectedLab.radiusMeters))
    : '';
  const graceMinutes = selectedLab && courseSettingsLoaded
    ? (graceDraft?.labId === selectedLab.id
      ? graceDraft.value
      : String(courseSettings?.graceMinutes ?? selectedLab.legacyGraceMinutes ?? 0))
    : '';

  const minSelectableDate = getMinScheduleDate(now);
  const selectedWeekday = weekdayForDate(date);
  const duration = getScheduleDuration(startTime, endTime);
  const availableStartTimes = getAvailableStartTimes(date, now);
  const availableEndTimes = getAvailableEndTimes(date, startTime, now);
  const validTimeInputs =
    Boolean(parseDateTime('2000-01-01', startTime)) &&
    Boolean(parseDateTime('2000-01-01', endTime));

  function handleDateChange(nextDate: string) {
    setDate(nextDate);
    const nextStartTimes = getAvailableStartTimes(nextDate, now);
    setStartTime((current) => nextStartTimes.includes(current) ? current : '');
    setEndTime('');
    setError('');
  }

  useEffect(() => {
    if (mode !== 'edit' || !scheduleId) return;
    let active = true;
    getPracticumRepository()
      .getSchedule(scheduleId)
      .then((item) => {
        if (!active) return;
        if (!item) {
          setLoadFailed(true);
          setError('Jadwal tidak ditemukan.');
          return;
        }
        setTitle(item.title);
        setDate(formatDateInput(item.startAt));
        setStartTime(formatTimeInput(item.startAt));
        setEndTime(formatTimeInput(item.endAt));
        setLocation(item.location);
        setOriginalLocation(item.location);
        setOriginalLabId(item.labId);
      })
      .catch((cause) => {
        if (!active) return;
        setLoadFailed(true);
        setError(practicumErrorMessage(cause));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [mode, scheduleId, reloadKey]);

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace(`/kelas/${classId}/jadwal`);
  }

  function retryLoad() {
    setLoading(true);
    setLoadFailed(false);
    setError('');
    setReloadKey((key) => key + 1);
  }

  async function submit() {
    if (submitting) return;
    const preservingLocation = mode === 'edit' && location && location === originalLocation;
    const activeLab = preservingLocation && originalLabId
      ? labOptions.find((lab) => lab.id === originalLabId)
      : labOptions.find((lab) => lab.name === location);
    if (!activeLab) {
      setError('Pilih lab aktif untuk mata kuliah ini.');
      return;
    }
    if (!courseSettingsLoaded) {
      setError('Pengaturan jadwal belum selesai dimuat. Coba lagi sebentar.');
      return;
    }
    const radiusValue = Number(radiusMeters);
    const graceValue = Number(graceMinutes);
    if (!radiusMeters.trim() || !Number.isFinite(radiusValue) || radiusValue < 1 || radiusValue > 5000) {
      setError('Radius presensi harus antara 1 dan 5000 meter.');
      return;
    }
    if (!graceMinutes.trim() || !Number.isSafeInteger(graceValue) || graceValue < 0) {
      setError('Batas keterlambatan harus berupa menit bulat, minimal 0.');
      return;
    }
    const startAt = parseDateTime(date, startTime);
    const endAt = parseDateTime(date, endTime);
    if (!startAt || !endAt) {
      setError('Gunakan format tanggal YYYY-MM-DD dan jam HH:mm.');
      return;
    }
    setSubmitting(true);
    setError('');
    let saved = false;
    try {
      const clean = validateScheduleInput({
        classId,
        title,
        startAt,
        endAt,
        location,
        labId: activeLab.id,
      });
      validateScheduleEndNotInPast(clean.endAt, new Date());
      if (mode === 'create') {
        await getPracticumRepository().createSchedule(clean);
      } else if (scheduleId) {
        await getPracticumRepository().updateSchedule(scheduleId, clean);
      } else {
        throw new Error('Jadwal tidak ditemukan.');
      }
      const currentGrace = courseSettings?.graceMinutes ?? activeLab.legacyGraceMinutes ?? 0;
      const radiusChanged = radiusValue !== activeLab.radiusMeters;
      const graceChanged = graceValue !== currentGrace;
      if (radiusChanged || graceChanged) {
        try {
          if (radiusChanged) {
            await saveLabLocation({
              name: activeLab.name,
              latitude: activeLab.latitude,
              longitude: activeLab.longitude,
              radiusMeters: radiusValue,
              building: activeLab.building,
              floor: activeLab.floor,
              plusCode: activeLab.plusCode,
            }, courseName, activeLab.id);
          }
          if (graceChanged) {
            await saveCourseLabSettings(courseName, { graceMinutes: graceValue });
          }
        } catch (cause) {
          throw new Error(`Jadwal tersimpan, tetapi pengaturan presensi gagal disimpan: ${practicumErrorMessage(cause)}`);
        }
      }
      saved = true;
    } catch (cause) {
      setError(practicumErrorMessage(cause));
    } finally {
      setSubmitting(false);
    }

    if (saved) {
      try {
        if (router.canGoBack()) {
          router.back();
        } else {
          router.replace(`/kelas/${classId}/jadwal`);
        }
      } catch {
        router.replace(`/kelas/${classId}/jadwal`);
      }
    }
  }

  const titleLabel = mode === 'create' ? 'Tambah Jadwal' : 'Edit Jadwal';

  return (
    <View style={styles.screen}>
      <PracticumHeader
        eyebrow="Aslab"
        title={titleLabel}
        subtitle="Atur waktu dan lokasi pertemuan praktikum."
        onBack={goBack}
      />

      {mode === 'edit' && loading ? <LoadingState message="Memuat jadwal…" /> : null}

      {mode === 'edit' && !loading && loadFailed ? (
        <ErrorState message={error || 'Jadwal tidak ditemukan.'} onRetry={retryLoad} />
      ) : null}

      {(!loading && !loadFailed) || mode === 'create' ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            {mode === 'create' && (defaultScheduleLabel || rosterLabName) ? (
              <View style={styles.defaultBanner}>
                <Text style={styles.defaultBannerTitle}>Mengikuti Default Kelas</Text>
                <Text style={styles.defaultBannerText}>
                  {[defaultScheduleLabel, rosterLabName].filter(Boolean).join(' · ')}. Kamu tetap
                  bisa mengubah tanggal, jam, atau lab jika pertemuan ini ada penyesuaian khusus.
                </Text>
              </View>
            ) : null}
            <PracticumField
              label="Judul Pertemuan"
              value={title}
              onChangeText={setTitle}
              placeholder="Contoh: Pertemuan 5 — UI dan Navigasi"
              editable={!submitting}
              maxLength={120}
            />
            <DatePickerField
              label="Tanggal"
              value={date}
              minDate={minSelectableDate}
              onChange={handleDateChange}
              disabled={submitting}
            />
            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Hari</Text>
              <View style={styles.weekdayOptions}>
                {weekdays.map((weekday) => {
                  const selected = selectedWeekday === weekday.value;
                  return (
                    <Pressable
                      key={weekday.value}
                      accessibilityRole="button"
                      accessibilityLabel={`Pilih hari ${weekday.label}`}
                      accessibilityState={{ selected, disabled: submitting }}
                      disabled={submitting}
                      onPress={() => {
                        setDate(nextDateForWeekday(date, weekday.value, minSelectableDate));
                        setError('');
                      }}
                      style={[styles.weekdayOption, selected && styles.selectedWeekdayOption]}
                    >
                      <Text style={[styles.weekdayText, selected && styles.selectedWeekdayText]}>
                        {weekday.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Text style={styles.dayNote}>
                Pilih hari untuk menetapkan tanggal pertemuan berikutnya; tanggal juga bisa dipilih
                langsung di kalender.
              </Text>
            </View>
            <View style={styles.timeRow}>
              <View style={styles.timeField}>
                <TimePickerField
                  label="Mulai"
                  value={startTime}
                  options={availableStartTimes}
                  onChange={(value) => {
                    setStartTime(value);
                    setEndTime((current) => current > value ? current : '');
                    setError('');
                  }}
                  disabled={submitting || availableStartTimes.length === 0}
                />
              </View>
              <View style={styles.timeField}>
                <TimePickerField
                  label="Selesai"
                  value={endTime}
                  options={availableEndTimes}
                  onChange={(value) => {
                    setEndTime(value);
                    setError('');
                  }}
                  disabled={submitting}
                />
              </View>
            </View>
            {duration ? (
              <Text style={styles.duration}>Durasi kegiatan: {duration}</Text>
            ) : validTimeInputs ? (
              <Text accessibilityRole="alert" style={styles.error}>
                Jam selesai harus lebih besar daripada jam mulai.
              </Text>
            ) : null}
            <OptionPickerField
              label="Lokasi"
              value={location}
              options={labOptions.map((lab) => lab.name)}
              placeholder="Pilih lab"
              onChange={(value) => {
                setLocation(value);
                setRadiusDraft(null);
                setGraceDraft(null);
              }}
              disabled={submitting}
              emptyMessage={labLoadError || 'Belum ada lokasi di koleksi labLocations. Tambahkan lokasi terlebih dahulu.'}
            />
            {mode === 'create' && rosterLabName ? (
              <Text style={styles.note}>
                Default mengikuti lab roster kelas ({rosterLabName}). Ubah jika jadwal ini pindah lab sementara.
              </Text>
            ) : null}
            {labLoadError ? <Text accessibilityRole="alert" style={styles.error}>{labLoadError}</Text> : null}
            {selectedLab && <View style={styles.attendanceSettings}>
              <Text style={styles.settingsTitle}>Pengaturan presensi jadwal</Text>
              <Text style={styles.note}>Radius berlaku untuk lab terpilih. Batas keterlambatan berlaku untuk mata kuliah ini.</Text>
              <PracticumField
                label="Cakupan lokasi presensi (meter)"
                value={radiusMeters}
                onChangeText={(value) => setRadiusDraft({ labId: selectedLab.id, value })}
                keyboardType="decimal-pad"
                placeholder="100"
                editable={!submitting}
              />
              <PracticumField
                label="Batas keterlambatan (menit)"
                value={graceMinutes}
                onChangeText={(value) => setGraceDraft({ labId: selectedLab.id, value })}
                keyboardType="number-pad"
                placeholder="0"
                editable={!submitting}
              />
            </View>}
            <Text style={styles.note}>
              Jam selesai jadwal harus setelah waktu sekarang agar sesi dapat dibuka. Untuk simulasi
              presensi terlambat, jam mulai hari ini dapat dipilih sebelum waktu sekarang.
            </Text>
            {error ? (
              <Text accessibilityRole="alert" style={styles.error}>
                {error}
              </Text>
            ) : null}
            <ActionButton
              title={
                submitting
                  ? 'Menyimpan…'
                  : mode === 'create'
                    ? 'Tambah Jadwal'
                    : 'Simpan Perubahan'
              }
              onPress={() => {
                void submit();
              }}
              disabled={submitting}
            />
            <ActionButton title="Batal" secondary onPress={goBack} disabled={submitting} />
          </View>
        </ScrollView>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  card: {
    backgroundColor: colors.surface,
    borderRadius: 24,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.xl,
    gap: spacing.lg,
  },
  defaultBanner: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    padding: spacing.md,
    gap: 2,
  },
  defaultBannerTitle: {
    color: colors.primary,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  defaultBannerText: {
    color: colors.primary,
    fontSize: typography.secondary,
    lineHeight: lineHeights.body,
  },
  attendanceSettings: {
    backgroundColor: colors.background,
    borderRadius: radius.lg,
    padding: spacing.md,
    gap: spacing.md,
  },
  settingsTitle: { color: colors.text, fontSize: typography.bodyLarge, fontWeight: fontWeights.bold },
  timeRow: { flexDirection: 'row', gap: spacing.md },
  timeField: { flex: 1 },
  field: { gap: spacing.sm },
  fieldLabel: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
  },
  weekdayOptions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  weekdayOption: {
    minHeight: 40,
    width: '30%',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  selectedWeekdayOption: {
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  weekdayText: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.semibold,
  },
  selectedWeekdayText: { color: colors.primary },
  dayNote: {
    color: colors.textMuted,
    fontSize: typography.caption,
    lineHeight: lineHeights.body,
  },
  duration: {
    color: colors.primary,
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
  },
  note: {
    color: colors.textMuted,
    fontSize: typography.secondary,
    lineHeight: lineHeights.body,
  },
  error: {
    color: colors.danger,
    fontSize: typography.body,
    lineHeight: lineHeights.body,
  },
});
