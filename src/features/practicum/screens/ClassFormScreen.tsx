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
  formatDefaultScheduleLabel,
  formatTimeInput,
  getScheduleDuration,
  nextDefaultScheduleDate,
  parseDateTime,
  weekdayForDate,
} from '../date-input';
import { practicumErrorMessage } from '../errors';
import {
  findClassRoutineConflict,
  findRoutineScheduleConflict,
} from '../schedule-conflict';
import { colors, fontWeights, lineHeights, radius, spacing, typography } from '../theme';
import type { PracticumClass, PracticumSchedule } from '../types';
import {
  getMinScheduleDate,
  SCHEDULE_END_TIME_OPTIONS,
  SCHEDULE_START_TIME_OPTIONS,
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
  { label: 'Min', full: 'Minggu', value: 0 },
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
  const [defaultWeekday, setDefaultWeekday] = useState<number | null>(null);
  const [defaultStartTime, setDefaultStartTime] = useState('');
  const [defaultEndTime, setDefaultEndTime] = useState('');
  const [createWeeklySchedule, setCreateWeeklySchedule] = useState(false);
  const [firstDate, setFirstDate] = useState('');
  const [weekCount, setWeekCount] = useState<number>(4);
  const [now] = useState(() => new Date());
  const [loading, setLoading] = useState(mode === 'edit');
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [scopedClasses, setScopedClasses] = useState<PracticumClass[]>([]);
  const [labScheduleState, setLabScheduleState] = useState<{
    labId: string;
    items: PracticumSchedule[];
  } | null>(null);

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
        setDefaultWeekday(item.defaultWeekday ?? null);
        setDefaultStartTime(item.defaultStartTime ?? '');
        setDefaultEndTime(item.defaultEndTime ?? '');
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

  useEffect(() => {
    if (!scopedCourses || scopedCourses.length === 0) return;
    let active = true;
    void getPracticumRepository()
      .listClassesForAslab(scopedCourses)
      .then((items) => {
        if (active) setScopedClasses(items);
      })
      .catch(() => {
        if (active) setScopedClasses([]);
      });
    return () => {
      active = false;
    };
  }, [scopedCourses]);

  useEffect(() => {
    if (!effectiveLabId) return;
    let active = true;
    void getPracticumRepository()
      .listSchedulesForLab(effectiveLabId, selectedLab?.name)
      .then((items) => {
        if (active) setLabScheduleState({ labId: effectiveLabId, items });
      })
      .catch(() => {
        if (active) setLabScheduleState({ labId: effectiveLabId, items: [] });
      });
    return () => {
      active = false;
    };
  }, [effectiveLabId, selectedLab?.name]);

  const labSchedules = useMemo(
    () => (effectiveLabId && labScheduleState?.labId === effectiveLabId ? labScheduleState.items : []),
    [effectiveLabId, labScheduleState],
  );

  const liveRoutineConflict = useMemo(() => {
    if (!effectiveLabId || defaultWeekday === null || !defaultStartTime || !defaultEndTime) {
      return '';
    }
    if (defaultStartTime >= defaultEndTime) return '';
    const classConflict = findClassRoutineConflict(scopedClasses, {
      labId: effectiveLabId,
      defaultWeekday,
      defaultStartTime,
      defaultEndTime,
      excludeClassId: classId,
    });
    if (classConflict) {
      return `Bentrok dengan ${classConflict.className} (${classConflict.courseName}) di ${selectedLabName || 'ruang lab ini'} (${classConflict.defaultStartTime}–${classConflict.defaultEndTime}).`;
    }
    const scheduleConflict = findRoutineScheduleConflict(labSchedules, {
      labId: effectiveLabId,
      location: selectedLab?.name,
      defaultWeekday,
      defaultStartTime,
      defaultEndTime,
      excludeClassId: classId,
    });
    if (scheduleConflict) {
      const owner = scopedClasses.find((item) => item.id === scheduleConflict.classId);
      const ownerLabel = owner ? ` · ${owner.className} (${owner.courseName})` : '';
      const timeRange = `${formatTimeInput(scheduleConflict.startAt)}–${formatTimeInput(scheduleConflict.endAt)}`;
      return `Bentrok dengan "${scheduleConflict.title}"${ownerLabel} di ${scheduleConflict.location} (${timeRange}).`;
    }
    return '';
  }, [
    effectiveLabId,
    selectedLab?.name,
    selectedLabName,
    defaultWeekday,
    defaultStartTime,
    defaultEndTime,
    scopedClasses,
    labSchedules,
    classId,
  ]);

  const minSelectableDate = getMinScheduleDate(now);
  const defaultStartOptions = useMemo(() => SCHEDULE_START_TIME_OPTIONS, []);
  const defaultEndOptions = useMemo(
    () =>
      defaultStartTime
        ? SCHEDULE_END_TIME_OPTIONS.filter((slot) => slot > defaultStartTime)
        : [...SCHEDULE_END_TIME_OPTIONS],
    [defaultStartTime],
  );
  const defaultDuration = getScheduleDuration(defaultStartTime, defaultEndTime);
  const defaultScheduleSummary = formatDefaultScheduleLabel(
    defaultWeekday ?? undefined,
    defaultStartTime || undefined,
    defaultEndTime || undefined,
  );
  const hasAnyDefaultSchedule =
    defaultWeekday !== null || defaultStartTime !== '' || defaultEndTime !== '';

  function selectDefaultWeekday(weekdayValue: number) {
    const next = defaultWeekday === weekdayValue ? null : weekdayValue;
    setDefaultWeekday(next);
    if (next !== null && createWeeklySchedule) {
      setFirstDate(nextDefaultScheduleDate(next, defaultEndTime || '23:59', [], now));
    }
    setError('');
  }

  function clearDefaultSchedule() {
    setDefaultWeekday(null);
    setDefaultStartTime('');
    setDefaultEndTime('');
    setCreateWeeklySchedule(false);
    setFirstDate('');
    setError('');
  }

  function toggleCreateWeeklySchedule() {
    const next = !createWeeklySchedule;
    setCreateWeeklySchedule(next);
    if (next && defaultWeekday !== null && !firstDate) {
      setFirstDate(nextDefaultScheduleDate(defaultWeekday, defaultEndTime || '23:59', [], now));
    }
    setError('');
  }

  function handleFirstDateChange(nextDate: string) {
    setFirstDate(nextDate);
    const day = weekdayForDate(nextDate);
    if (day !== null) {
      setDefaultWeekday(day);
    }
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
        throw new Error('Pilih ruang lab terlebih dahulu.');
      }
      if (liveRoutineConflict) {
        throw new Error(liveRoutineConflict);
      }

      const scheduleInput = hasAnyDefaultSchedule
        ? {
            defaultWeekday,
            defaultStartTime,
            defaultEndTime,
          }
        : mode === 'edit'
          ? {
              defaultWeekday: null,
              defaultStartTime: null,
              defaultEndTime: null,
            }
          : {};

      const clean = validateClassInput({
        className,
        courseName,
        ...(effectiveLabId && !rosterLabId ? { labId: effectiveLabId } : {}),
        ...scheduleInput,
      });

      const weeklySlots: { title: string; startAt: Date; endAt: Date }[] = [];
      if (mode === 'create' && createWeeklySchedule) {
        if (!selectedLab) {
          throw new Error('Pilih ruang lab terlebih dahulu.');
        }
        if (!clean.defaultStartTime || !clean.defaultEndTime) {
          throw new Error('Lengkapi hari, jam mulai, dan jam selesai jadwal rutin.');
        }
        const firstStart = parseDateTime(firstDate, clean.defaultStartTime);
        const firstEnd = parseDateTime(firstDate, clean.defaultEndTime);
        if (!firstStart || !firstEnd) {
          throw new Error('Pilih tanggal pertemuan pertama yang valid.');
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
        if (weeklySlots.length > 0 && selectedLab) {
          await repo.checkLabSlotsConflict(selectedLab.id, selectedLab.name, weeklySlots);
        }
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
      ? 'Informasi kelas dan jadwal rutin.'
      : 'Perbarui informasi kelas dan jadwal rutin.';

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
            <OptionPickerField
              label="Mata Kuliah"
              value={courseName}
              options={scopedCourses ?? []}
              placeholder={
                scopedCourses === null
                  ? 'Memuat mata kuliah…'
                  : 'Pilih mata kuliah'
              }
              onChange={(value) => {
                setCourseName(value);
                setSelectedLabId(undefined);
                setError('');
              }}
              disabled={submitting || scopedCourses === null || !!rosterLabId}
              emptyMessage="Belum ada mata kuliah pada akun Aslab ini."
              includeCurrentValue={mode === 'edit'}
            />
            <OptionPickerField
              label="Ruang Lab"
              value={selectedLabName}
              options={courseLabs.map((lab) => lab.name)}
              placeholder={
                !courseName
                  ? 'Pilih mata kuliah dahulu'
                  : !labsReady
                    ? 'Memuat ruang lab…'
                    : courseLabs.length === 0
                      ? 'Belum ada lab tertaut'
                      : 'Pilih ruang lab'
              }
              onChange={(chosenName) => {
                const matched = courseLabs.find((lab) => lab.name === chosenName);
                setSelectedLabId(matched?.id);
                setError('');
              }}
              disabled={submitting || !courseName || !labsReady || !!rosterLabId}
              emptyMessage="Tautkan ruang lab di tab Lab."
              includeCurrentValue={Boolean(rosterLabId)}
            />
            {courseName && labsReady && courseLabs.length === 0 && !rosterLabId ? (
              <Text style={styles.note}>Belum ada ruang lab tertaut pada mata kuliah ini.</Text>
            ) : null}

            <View style={styles.scheduleSection}>
              <View style={styles.sectionHeaderRow}>
                <Text style={styles.sectionTitle}>Jadwal Rutin</Text>
                {hasAnyDefaultSchedule ? (
                  <Pressable
                    accessibilityRole="button"
                    disabled={submitting}
                    onPress={clearDefaultSchedule}
                    style={styles.clearLink}
                  >
                    <Text style={styles.clearLinkText}>Hapus</Text>
                  </Pressable>
                ) : null}
              </View>

              <View style={styles.fieldGroup}>
                <Text style={styles.fieldLabel}>Hari</Text>
                <View style={styles.chipRow}>
                  {weekdays.map((weekday) => {
                    const selected = defaultWeekday === weekday.value;
                    return (
                      <Pressable
                        key={weekday.value}
                        accessibilityRole="button"
                        accessibilityLabel={`Pilih hari ${weekday.full}`}
                        accessibilityState={{ selected, disabled: submitting }}
                        disabled={submitting}
                        onPress={() => selectDefaultWeekday(weekday.value)}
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

              <View style={styles.timeRow}>
                <View style={styles.timeField}>
                  <TimePickerField
                    label="Mulai"
                    value={defaultStartTime}
                    options={defaultStartOptions}
                    onChange={(value) => {
                      setDefaultStartTime(value);
                      setDefaultEndTime((current) => (current > value ? current : ''));
                      setError('');
                    }}
                    disabled={submitting}
                  />
                </View>
                <View style={styles.timeField}>
                  <TimePickerField
                    label="Selesai"
                    value={defaultEndTime}
                    options={defaultEndOptions}
                    onChange={(value) => {
                      setDefaultEndTime(value);
                      setError('');
                    }}
                    disabled={submitting || !defaultStartTime}
                  />
                </View>
              </View>

              {liveRoutineConflict ? (
                <View style={styles.conflictBox}>
                  <Text accessibilityRole="alert" style={styles.conflictText}>
                    {liveRoutineConflict}
                  </Text>
                </View>
              ) : defaultScheduleSummary && defaultDuration ? (
                <View style={styles.previewBox}>
                  <Text style={styles.previewText}>
                    {defaultScheduleSummary} ({defaultDuration})
                    {selectedLabName ? ` · ${selectedLabName}` : ''}
                  </Text>
                </View>
              ) : null}
            </View>

            {mode === 'create' && (
              <View style={styles.scheduleSection}>
                <Pressable
                  accessibilityRole="switch"
                  accessibilityState={{ checked: createWeeklySchedule, disabled: submitting }}
                  disabled={submitting}
                  onPress={toggleCreateWeeklySchedule}
                  style={styles.toggleRow}
                >
                  <Text style={styles.sectionTitle}>Buat Pertemuan Mingguan</Text>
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
                    <DatePickerField
                      label="Tanggal Mulai"
                      value={firstDate}
                      minDate={minSelectableDate}
                      onChange={handleFirstDateChange}
                      disabled={submitting}
                    />

                    <View style={styles.fieldGroup}>
                      <Text style={styles.fieldLabel}>Jumlah Pertemuan</Text>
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

                    {selectedLabName && firstDate && defaultScheduleSummary && defaultDuration ? (
                      <View style={styles.previewBox}>
                        <Text style={styles.previewText}>
                          Pertemuan 1–{weekCount} · {defaultScheduleSummary} · {selectedLabName}
                        </Text>
                      </View>
                    ) : (
                      <Text style={styles.note}>
                        Lengkapi ruang lab, jadwal rutin, dan tanggal mulai.
                      </Text>
                    )}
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
              disabled={submitting || Boolean(liveRoutineConflict)}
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
  sectionHeaderRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: spacing.md,
  },
  clearLink: {
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  clearLinkText: {
    color: colors.danger,
    fontSize: typography.caption,
    fontWeight: fontWeights.bold,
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
  conflictBox: {
    backgroundColor: '#FEF2F2',
    borderWidth: 1,
    borderColor: '#FECACA',
    borderRadius: radius.md,
    padding: spacing.md,
  },
  conflictText: {
    color: colors.danger,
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
