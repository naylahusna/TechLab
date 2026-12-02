import { useEffect, useMemo, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../../components/ActionButton';
import { Text } from '../../../components/Text';
import { resolveCourseLabs } from '../../assistant/lab-location-policy';
import {
  watchAslabCourses,
  watchCourseLabSettings,
  watchLabLocations,
  type CourseLabSettings,
  type LabLocation,
} from '../../assistant/lab-locations';
import { useAuth } from '../../auth/AuthProvider';
import { getPracticumRepository } from '../client';
import { DatePickerField } from '../components/DatePickerField';
import { OptionPickerField } from '../components/OptionPickerField';
import { PracticumField } from '../components/PracticumField';
import { PracticumHeader } from '../components/PracticumHeader';
import { ErrorState, LoadingState } from '../components/StateViews';
import { TimePickerField } from '../components/TimePickerField';
import {
  getScheduleDuration,
  nextDateForWeekday,
  parseDateTime,
  weekdayForDate,
} from '../date-input';
import { practicumErrorMessage } from '../errors';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';
import {
  getAvailableEndTimes,
  getAvailableStartTimes,
  getMinScheduleDate,
  validateClassInput,
  validateScheduleNotInPast,
} from '../validation';

const weekdays = [
  { label: 'Sen', full: 'Senin', value: 1 },
  { label: 'Sel', full: 'Selasa', value: 2 },
  { label: 'Rab', full: 'Rabu', value: 3 },
  { label: 'Kam', full: 'Kamis', value: 4 },
  { label: 'Jum', full: 'Jumat', value: 5 },
  { label: 'Sab', full: 'Sabtu', value: 6 },
] as const;

const weekCountOptions = [1, 4, 8, 12, 14] as const;

type ClassFormScreenProps = {
  mode: 'create' | 'edit';
  classId?: string;
};

export function ClassFormScreen({ mode, classId }: ClassFormScreenProps) {
  const auth = useAuth();
  const router = useRouter();
  const [className, setClassName] = useState('');
  const [courseName, setCourseName] = useState('');
  const [scopedCourses, setScopedCourses] = useState<string[] | null>(null);
  const [labs, setLabs] = useState<LabLocation[] | null>(null);
  const [courseSettings, setCourseSettings] = useState<{
    course: string;
    value: CourseLabSettings | null;
  } | null>(null);
  const [selectedLabId, setSelectedLabId] = useState<string>();
  const [rosterLabId, setRosterLabId] = useState<string>();
  const [createWeeklySchedule, setCreateWeeklySchedule] = useState(false);
  const [firstDate, setFirstDate] = useState('');
  const [startTime, setStartTime] = useState('');
  const [endTime, setEndTime] = useState('');
  const [weekCount, setWeekCount] = useState<number>(4);
  const [now] = useState(() => new Date());
  const [loading, setLoading] = useState(mode === 'edit');
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const actorUid = auth.profile?.uid;
  useEffect(() => {
    if (!actorUid) return;
    return watchAslabCourses(
      actorUid,
      (courses) => {
        setScopedCourses(courses);
        if (mode === 'create' && courses.length === 1) {
          setCourseName((current) => current || courses[0]);
        }
      },
      (cause) => {
        setScopedCourses([]);
        setError((prev) => prev || practicumErrorMessage(cause));
      },
    );
  }, [actorUid, mode]);

  useEffect(
    () =>
      watchLabLocations(
        (items) => setLabs(items),
        (cause) => {
          setLabs([]);
          setError((prev) => prev || practicumErrorMessage(cause));
        },
      ),
    [],
  );

  useEffect(() => {
    if (!courseName) return;
    return watchCourseLabSettings(
      courseName,
      (value) => setCourseSettings({ course: courseName, value }),
      (cause) => {
        setCourseSettings({ course: courseName, value: null });
        setError((prev) => prev || practicumErrorMessage(cause));
      },
    );
  }, [courseName]);

  useEffect(() => {
    if (mode !== 'edit' || !classId) return;
    let active = true;
    getPracticumRepository()
      .getClass(classId)
      .then((item) => {
        if (!active) return;
        if (!item) {
          setLoadFailed(true);
          setError('Kelas tidak ditemukan.');
          return;
        }
        setClassName(item.className);
        setCourseName(item.courseName);
        setRosterLabId(item.labId);
        setSelectedLabId(item.labId);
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
  }, [mode, classId, reloadKey]);

  const settingsReady = !courseName || courseSettings?.course === courseName;
  const labsReady = labs !== null && settingsReady;
  const courseLabs = useMemo(() => {
    if (!courseName || !labsReady || !labs) return [];
    const labIds =
      courseSettings?.course === courseName ? courseSettings.value?.labIds : undefined;
    return resolveCourseLabs(labs, courseName, labIds);
  }, [courseName, labsReady, labs, courseSettings]);

  const effectiveLabId = useMemo(() => {
    if (rosterLabId) return rosterLabId;
    if (selectedLabId && courseLabs.some((lab) => lab.id === selectedLabId)) return selectedLabId;
    if (courseLabs.length === 1) return courseLabs[0].id;
    return undefined;
  }, [rosterLabId, selectedLabId, courseLabs]);

  const selectedLab = useMemo(
    () =>
      effectiveLabId
        ? (courseLabs.find((lab) => lab.id === effectiveLabId) ??
          labs?.find((lab) => lab.id === effectiveLabId))
        : undefined,
    [effectiveLabId, courseLabs, labs],
  );
  const selectedLabName = selectedLab?.name ?? effectiveLabId ?? '';

  const minSelectableDate = getMinScheduleDate(now);
  const selectedWeekday = weekdayForDate(firstDate);
  const weekdayFullName = weekdays.find((item) => item.value === selectedWeekday)?.full ?? '';
  const duration = getScheduleDuration(startTime, endTime);
  const availableStartTimes = getAvailableStartTimes(firstDate, now);
  const availableEndTimes = getAvailableEndTimes(firstDate, startTime, now);

  function handleDateChange(nextDate: string) {
    setFirstDate(nextDate);
    const nextStartTimes = getAvailableStartTimes(nextDate, now);
    setStartTime((current) => (nextStartTimes.includes(current) ? current : ''));
    setEndTime('');
    setError('');
  }

  if (!auth.profile) return <Redirect href="/" />;

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: '/kelola-pengguna', params: { tab: 'kelas' } });
  }

  function retryLoad() {
    setLoading(true);
    setLoadFailed(false);
    setError('');
    setReloadKey((key) => key + 1);
  }

  async function submit() {
    if (!auth.profile || submitting) return;
    setSubmitting(true);
    setError('');
    let targetPath = '';
    try {
      if (!rosterLabId && courseName.trim() && labsReady && courseLabs.length > 0 && !effectiveLabId) {
        throw new Error(
          'Pilih lab roster terlebih dahulu agar kelas siap untuk Kelola Asprak dan Peserta.',
        );
      }
      const clean = validateClassInput({
        className,
        courseName,
        ...(effectiveLabId && !rosterLabId ? { labId: effectiveLabId } : {}),
      });

      const weeklySlots: { title: string; startAt: Date; endAt: Date }[] = [];
      if (mode === 'create' && createWeeklySchedule) {
        if (!selectedLab) {
          throw new Error('Pilih lab roster terlebih dahulu untuk membuat jadwal rutin mingguan.');
        }
        const firstStart = parseDateTime(firstDate, startTime);
        const firstEnd = parseDateTime(firstDate, endTime);
        if (!firstStart || !firstEnd) {
          throw new Error('Lengkapi tanggal pertemuan pertama, jam mulai, dan jam selesai.');
        }
        if (firstStart.getTime() >= firstEnd.getTime()) {
          throw new Error('Jam selesai harus lebih besar daripada jam mulai.');
        }
        validateScheduleNotInPast(firstStart, new Date());
        for (let i = 0; i < weekCount; i += 1) {
          const startAt = new Date(
            firstStart.getFullYear(),
            firstStart.getMonth(),
            firstStart.getDate() + i * 7,
            firstStart.getHours(),
            firstStart.getMinutes(),
            0,
            0,
          );
          const endAt = new Date(
            firstEnd.getFullYear(),
            firstEnd.getMonth(),
            firstEnd.getDate() + i * 7,
            firstEnd.getHours(),
            firstEnd.getMinutes(),
            0,
            0,
          );
          weeklySlots.push({ title: `Pertemuan ${i + 1}`, startAt, endAt });
        }
      }

      const repo = getPracticumRepository();
      if (mode === 'create') {
        const createdClassId = await repo.createClass(clean);
        if (weeklySlots.length > 0 && selectedLab) {
          for (const slot of weeklySlots) {
            await repo.createSchedule({
              classId: createdClassId,
              title: slot.title,
              startAt: slot.startAt,
              endAt: slot.endAt,
              location: selectedLab.name,
              labId: selectedLab.id,
            });
          }
          targetPath = `/kelas/${createdClassId}`;
        } else {
          targetPath = '/kelola-kelas';
        }
      } else if (classId) {
        await repo.updateClass(classId, clean);
        targetPath = `/kelas/${classId}`;
      } else {
        throw new Error('Kelas tidak ditemukan.');
      }
    } catch (cause) {
      setError(practicumErrorMessage(cause));
    } finally {
      setSubmitting(false);
    }

    if (targetPath) {
      try {
        if (targetPath.startsWith('/kelas/') && mode === 'create') {
          router.replace(targetPath);
        } else if (router.canGoBack()) {
          router.back();
        } else {
          router.replace(targetPath);
        }
      } catch {
        router.replace(targetPath);
      }
    }
  }

  const title = mode === 'create' ? 'Tambah Kelas' : 'Edit Kelas';
  const subtitle =
    mode === 'create'
      ? 'Buat kelas praktikum, lab roster, dan jadwal rutin mingguan dalam satu langkah.'
      : 'Perbarui informasi kelas praktikum.';

  return (
    <View style={styles.screen}>
      <PracticumHeader
        eyebrow="Aslab"
        title={title}
        subtitle={subtitle}
        onBack={goBack}
      />

      {mode === 'edit' && loading ? <LoadingState message="Memuat kelas…" /> : null}

      {mode === 'edit' && !loading && loadFailed ? (
        <ErrorState message={error || 'Kelas tidak ditemukan.'} onRetry={retryLoad} />
      ) : null}

      {(!loading && !loadFailed) || mode === 'create' ? (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.card}>
            <PracticumField
              label="Nama Kelas"
              value={className}
              onChangeText={setClassName}
              placeholder="Contoh: Informatika A-1"
              editable={!submitting}
            />
            <Text style={styles.note}>
              Gunakan format kelompok lab seperti Informatika A-1 atau Informatika A-2 agar mudah
              dipilih saat pindah lab praktikan.
            </Text>
            <OptionPickerField
              label="Mata Kuliah"
              value={courseName}
              options={scopedCourses ?? []}
              placeholder={
                scopedCourses === null
                  ? 'Memuat daftar mata kuliah…'
                  : 'Pilih mata kuliah praktikum'
              }
              onChange={(value) => {
                setCourseName(value);
                setSelectedLabId(undefined);
                setError('');
              }}
              disabled={submitting || scopedCourses === null || !!rosterLabId}
              emptyMessage="Belum ada mata kuliah dalam cakupan akun Aslab ini."
              includeCurrentValue={mode === 'edit'}
            />
            <Text style={styles.note}>
              {rosterLabId
                ? 'Mata kuliah terkunci karena kelas sudah terhubung ke lab roster.'
                : 'Pilihan mata kuliah otomatis mengikuti cakupan penugasan akun Aslabmu.'}
            </Text>
            <OptionPickerField
              label="Lab Roster"
              value={selectedLabName}
              options={courseLabs.map((lab) => lab.name)}
              placeholder={
                !courseName
                  ? 'Pilih mata kuliah terlebih dahulu'
                  : !labsReady
                    ? 'Memuat daftar lab…'
                    : courseLabs.length === 0
                      ? 'Belum ada lab tertaut'
                      : 'Pilih lab roster kelas'
              }
              onChange={(chosenName) => {
                const matched = courseLabs.find((lab) => lab.name === chosenName);
                setSelectedLabId(matched?.id);
                setError('');
              }}
              disabled={submitting || !courseName || !labsReady || !!rosterLabId}
              emptyMessage="Belum ada lab yang tertaut ke mata kuliah ini. Tautkan lab terlebih dahulu di tab Lab."
              includeCurrentValue={Boolean(rosterLabId)}
            />
            <Text style={styles.note}>
              {rosterLabId
                ? 'Lab roster sudah ditetapkan untuk kelas ini dan tidak dapat diubah.'
                : courseName && labsReady && courseLabs.length === 0
                  ? 'Belum ada lab tertaut ke mata kuliah ini. Kamu bisa menautkan lab di tab Lab lalu menetapkannya nanti.'
                  : 'Dengan memilih lab roster di sini, kelas langsung siap untuk Kelola Asprak dan Kelola Peserta.'}
            </Text>

            {mode === 'create' && (
              <View style={styles.scheduleSection}>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: createWeeklySchedule, disabled: submitting }}
                  disabled={submitting}
                  onPress={() => {
                    setCreateWeeklySchedule((current) => !current);
                    setError('');
                  }}
                  style={styles.toggleRow}
                >
                  <View style={styles.toggleCopy}>
                    <Text style={styles.sectionTitle}>Jadwal Rutin Mingguan</Text>
                    <Text style={styles.note}>
                      Otomatis buat jadwal tiap minggu di lab dan jam yang sama (tetap bisa diubah
                      per pertemuan jika ada kondisi khusus).
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.togglePill,
                      createWeeklySchedule && styles.togglePillActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.togglePillText,
                        createWeeklySchedule && styles.togglePillTextActive,
                      ]}
                    >
                      {createWeeklySchedule ? 'Aktif' : 'Opsional'}
                    </Text>
                  </View>
                </Pressable>

                {createWeeklySchedule && (
                  <View style={styles.scheduleFields}>
                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Hari Rutin</Text>
                      <View style={styles.chipRow}>
                        {weekdays.map((weekday) => {
                          const selected = selectedWeekday === weekday.value;
                          return (
                            <Pressable
                              key={weekday.value}
                              accessibilityRole="button"
                              accessibilityLabel={`Pilih hari ${weekday.full}`}
                              accessibilityState={{ selected, disabled: submitting }}
                              disabled={submitting}
                              onPress={() => {
                                handleDateChange(
                                  nextDateForWeekday(firstDate, weekday.value, minSelectableDate),
                                );
                              }}
                              style={[styles.chip, selected && styles.chipActive]}
                            >
                              <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                                {weekday.label}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>

                    <DatePickerField
                      label="Tanggal Pertemuan Pertama"
                      value={firstDate}
                      minDate={minSelectableDate}
                      onChange={handleDateChange}
                      disabled={submitting}
                    />

                    <View style={styles.timeRow}>
                      <View style={styles.timeField}>
                        <TimePickerField
                          label="Jam Mulai"
                          value={startTime}
                          options={availableStartTimes}
                          onChange={(value) => {
                            setStartTime(value);
                            setEndTime((current) => (current > value ? current : ''));
                            setError('');
                          }}
                          disabled={submitting || !firstDate || availableStartTimes.length === 0}
                        />
                      </View>
                      <View style={styles.timeField}>
                        <TimePickerField
                          label="Jam Selesai"
                          value={endTime}
                          options={availableEndTimes}
                          onChange={(value) => {
                            setEndTime(value);
                            setError('');
                          }}
                          disabled={submitting || !startTime}
                        />
                      </View>
                    </View>

                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Jumlah Pertemuan Mingguan</Text>
                      <View style={styles.chipRow}>
                        {weekCountOptions.map((count) => {
                          const selected = weekCount === count;
                          return (
                            <Pressable
                              key={count}
                              accessibilityRole="button"
                              accessibilityState={{ selected, disabled: submitting }}
                              disabled={submitting}
                              onPress={() => setWeekCount(count)}
                              style={[styles.chip, selected && styles.chipActive]}
                            >
                              <Text style={[styles.chipText, selected && styles.chipTextActive]}>
                                {count}x
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    </View>

                    {selectedLabName && firstDate && duration ? (
                      <View style={styles.previewBox}>
                        <Text style={styles.previewText}>
                          Akan membuat {weekCount} jadwal rutin setiap{' '}
                          {weekdayFullName || 'minggu'}, {startTime}–{endTime} ({duration}) di{' '}
                          {selectedLabName} (Pertemuan 1–{weekCount}).
                        </Text>
                      </View>
                    ) : null}
                  </View>
                )}
              </View>
            )}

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
                    ? createWeeklySchedule
                      ? `Tambah Kelas & ${weekCount} Jadwal`
                      : 'Tambah Kelas'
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
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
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
  note: {
    color: colors.textMuted,
    fontSize: typography.secondary,
    lineHeight: lineHeights.body,
  },
  scheduleSection: {
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.lg,
    gap: spacing.md,
  },
  toggleRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  toggleCopy: {
    flex: 1,
    gap: spacing.xs,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: typography.bodyLarge,
    fontWeight: fontWeights.bold,
  },
  togglePill: {
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
  },
  togglePillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  togglePillText: {
    color: colors.textMuted,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
  },
  togglePillTextActive: {
    color: colors.white,
  },
  scheduleFields: {
    gap: spacing.md,
  },
  fieldGroup: {
    gap: spacing.sm,
  },
  fieldLabel: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.bold,
  },
  chipRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  chip: {
    minWidth: 48,
    minHeight: 38,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  chipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  chipText: {
    color: colors.text,
    fontSize: typography.secondary,
    fontWeight: fontWeights.semibold,
  },
  chipTextActive: {
    color: colors.white,
    fontWeight: fontWeights.bold,
  },
  timeRow: {
    flexDirection: 'row',
    gap: spacing.md,
  },
  timeField: {
    flex: 1,
  },
  previewBox: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  previewText: {
    color: colors.primary,
    fontSize: typography.secondary,
    fontWeight: fontWeights.semibold,
    lineHeight: lineHeights.body,
  },
  error: {
    color: colors.danger,
    fontSize: typography.body,
    lineHeight: lineHeights.body,
  },
});
