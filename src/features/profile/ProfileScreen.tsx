import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Text } from '../../components/Text';
import { useTabBarScroll } from '../../core/tab-bar-scroll';
import { ActionButton } from '../../components/ActionButton';
import { ConfirmationModal } from '../../components/ConfirmationModal';
import { useAuth } from '../auth/AuthProvider';
import { FormField } from '../auth/AuthForm';
import { authErrorMessage } from '../auth/model';
import { roleLabels } from '../../core/roles';
import { colors, spacing } from '../../theme/tokens';
import { NotificationSettings } from '../notifications/NotificationSettings';
import { initialsFor } from '../practicum/profile-view';
import { ScreenHeader } from '../practitioner/components/ScreenHeader';

export function ProfileScreen() {
  const auth = useAuth();
  const onScroll = useTabBarScroll();
  const router = useRouter();
  const [draft, setDraft] = useState<{ name: string; number: string } | null>(null);
  const name = draft?.name ?? auth.profile?.name ?? '';
  const number = draft?.number ?? auth.profile?.number ?? '';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [confirmLogout, setConfirmLogout] = useState(false);
  if (!auth.profile) return <Redirect href="/" />;
  const trimmedName = name.trim();
  const trimmedNumber = number.trim();
  const hasChanges =
    trimmedName !== auth.profile.name.trim() || trimmedNumber !== auth.profile.number.trim();
  const canSave = hasChanges && trimmedName.length > 0 && trimmedNumber.length > 0;
  async function save() {
    if (busy || !canSave) return;
    setBusy(true);
    setError('');
    setSuccess('');
    try {
      await auth.saveProfile({ name, number });
      setDraft(null);
      setSuccess('Profil berhasil disimpan.');
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (busy) return;
    setBusy(true);
    setError('');
    setConfirmLogout(false);
    try {
      await auth.logout();
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={styles.page}>
      <ScreenHeader
        title="Profil Pengguna"
        subtitle="Kelola identitas dan pengaturan notifikasi akun TechLab."
        roleLabel={roleLabels[auth.profile.role]}
        greeting={auth.profile.name}
        initials={initialsFor(auth.profile.name)}
      />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <View style={styles.card}>
        <Text style={styles.role}>{roleLabels[auth.profile.role]}</Text>
        <FormField
          label="Nama lengkap"
          value={name}
          onChangeText={(value) => {
            setDraft({ name: value, number });
            setError('');
            setSuccess('');
          }}
          editable={!busy}
        />
        <FormField
          label="NIM / ID"
          value={number}
          onChangeText={(value) => {
            setDraft({ name, number: value });
            setError('');
            setSuccess('');
          }}
          editable={!busy}
          maxLength={32}
        />
        {!!auth.account?.email && (
          <View style={styles.readOnlyField}>
            <Text style={styles.readOnlyLabel}>Email</Text>
            <View style={styles.readOnlyInput}>
              <Text style={styles.readOnlyValue}>{auth.account.email}</Text>
            </View>
          </View>
        )}
        <Text style={styles.copy}>
          Peran akun ditetapkan oleh pengelola. Email akun tidak diubah dari halaman profil.
        </Text>
        {auth.fromCache && (
          <Text style={styles.copy}>
            Menampilkan profil tersimpan. Perubahan memerlukan konfirmasi server.
          </Text>
        )}
        {!!error && (
          <Text accessibilityRole="alert" style={styles.error}>
            {error}
          </Text>
        )}
        {!!success && (
          <Text accessibilityLiveRegion="polite" style={styles.success}>
            {success}
          </Text>
        )}
        <ActionButton
          title={busy ? 'Memproses…' : 'Simpan perubahan'}
          disabled={busy || !canSave}
          onPress={() => {
            void save();
          }}
        />
        <ActionButton
          title="Keluar dari akun"
          secondary
          danger
          disabled={busy}
          onPress={() => setConfirmLogout(true)}
        />
      </View>
      {auth.profile.role === 'praktikan' && (
        <View style={styles.card}>
          <Text style={styles.role}>Tagihan & Riwayat Pembayaran</Text>
          <Text style={styles.copy}>
            Pantau tagihan denda keterlambatan, lanjutkan checkout Midtrans Sandbox, dan lihat
            riwayat pembayaran terverifikasi.
          </Text>
          <ActionButton
            testID="profile-open-bills"
            title="Buka tagihan denda"
            onPress={() => router.push('/tagihan')}
          />
        </View>
      )}
      {auth.isLabAdmin && (
        <View style={styles.card}>
          <Text style={styles.role}>Dashboard Aslab</Text>
          <Text style={styles.copy}>
            Pantau jumlah lab, praktikan unik, status kegiatan tiap lab, dan pemasukan denda
            terverifikasi per hari, minggu, atau bulan.
          </Text>
          <ActionButton
            testID="profile-open-aslab-dashboard"
            title="Buka dashboard Aslab"
            onPress={() => router.push('/dashboard-aslab')}
          />
        </View>
      )}
      <NotificationSettings />
      <ConfirmationModal
        visible={confirmLogout}
        title="Keluar dari TechLab?"
        description="Kamu perlu login kembali untuk mengakses akun."
        confirmLabel="Keluar"
        confirmDanger
        onConfirm={() => {
          void logout();
        }}
        onCancel={() => setConfirmLogout(false)}
      />
      </ScrollView>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.background },
  scroll: { flex: 1 },
  content: {
    width: '100%',
    maxWidth: 760,
    alignSelf: 'center',
    padding: spacing.lg,
    paddingBottom: 40,
    gap: 16,
  },
  card: {
    padding: 24,
    borderRadius: 28,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.line,
    gap: 18,
  },
  role: { color: colors.navy, fontSize: 20, fontWeight: '800' },
  readOnlyField: { gap: 8 },
  readOnlyLabel: { color: colors.navy, fontSize: 13, fontWeight: '700' },
  readOnlyInput: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 14,
    minHeight: 50,
    justifyContent: 'center',
    backgroundColor: colors.background,
    opacity: 0.78,
  },
  readOnlyValue: { color: colors.muted, fontSize: 16 },
  copy: { color: colors.muted, fontSize: 13, lineHeight: 21 },
  error: { color: colors.danger, lineHeight: 21 },
  success: { color: colors.success, lineHeight: 21 },
});
