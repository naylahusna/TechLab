import { useEffect, useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';

import { ActionButton } from '../../../components/ActionButton';
import { Text } from '../../../components/Text';
import { watchAslabCourses } from '../../assistant/lab-locations';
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

  if (!auth.profile) return <Redirect href="/" />;

  function goBack() {
    if (router.canGoBack()) router.back();
    else router.replace('/kelas');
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
      const clean = validateClassInput({ className, courseName });
      if (mode === 'create') {
        await getPracticumRepository().createClass(clean);
        targetPath = '/kelas';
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
      ? 'Buat kelas praktikum baru dalam cakupan mata kuliahmu.'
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
