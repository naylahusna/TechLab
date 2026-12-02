import { useEffect, useMemo, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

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
import { OptionPickerField } from '../components/OptionPickerField';
import { PracticumField } from '../components/PracticumField';
import { PracticumHeader } from '../components/PracticumHeader';
import { ErrorState, LoadingState } from '../components/StateViews';
import { practicumErrorMessage } from '../errors';
import { colors, lineHeights, spacing, typography } from '../theme';
import { validateClassInput } from '../validation';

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

  const selectedLabName = useMemo(() => {
    if (!effectiveLabId) return '';
    return (
      courseLabs.find((lab) => lab.id === effectiveLabId)?.name ??
      labs?.find((lab) => lab.id === effectiveLabId)?.name ??
      effectiveLabId
    );
  }, [effectiveLabId, courseLabs, labs]);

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
      if (mode === 'create') {
        await getPracticumRepository().createClass(clean);
        targetPath = '/kelola-kelas';
      } else if (classId) {
        await getPracticumRepository().updateClass(classId, clean);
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
        if (router.canGoBack()) {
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
      ? 'Buat kelas praktikum baru beserta lab roster dalam cakupan mata kuliahmu.'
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
                    ? 'Tambah Kelas'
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
  error: {
    color: colors.danger,
    fontSize: typography.body,
    lineHeight: lineHeights.body,
  },
});
