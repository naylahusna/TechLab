import { useState } from 'react';
import { Redirect, useRouter } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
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

type MenuIcon = 'user' | 'bell' | 'bill' | 'dashboard' | 'logout';
const iconPaths: Record<MenuIcon, string> = {
  user: 'M20 21v-2a7 7 0 0 0-14 0v2M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0Z',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4',
  bill: 'M5 3h14v18l-3-2-4 2-4-2-3 2V3Zm4 5h6m-6 4h6',
  dashboard: 'M3 3h7v7H3V3Zm11 0h7v7h-7V3ZM3 14h7v7H3v-7Zm11 0h7v7h-7v-7Z',
  logout: 'M9 4H4v16h5m5-13 5 5-5 5m-6-5h11',
};

function ProfileMenuRow({ title, subtitle, icon, onPress, expanded, danger = false, disabled = false, testID }: {
  title: string;
  subtitle?: string;
  icon: MenuIcon;
  onPress: () => void;
  expanded?: boolean;
  danger?: boolean;
  disabled?: boolean;
  testID?: string;
}) {
  const tint = danger ? colors.danger : colors.blue;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ disabled, ...(expanded === undefined ? {} : { expanded }) }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [styles.menuRow, pressed && styles.pressed, disabled && styles.disabled]}
    >
      <View style={[styles.menuIcon, danger && styles.menuIconDanger]}>
        <Svg width={19} height={19} viewBox="0 0 24 24" fill="none" aria-hidden={true}>
          <Path d={iconPaths[icon]} stroke={tint} strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </View>
      <View style={styles.menuCopy}>
        <Text style={[styles.menuTitle, danger && styles.dangerText]}>{title}</Text>
        {subtitle ? <Text style={styles.menuSubtitle}>{subtitle}</Text> : null}
      </View>
      <Text style={[styles.chevron, danger && styles.dangerText]}>{expanded ? '−' : '›'}</Text>
    </Pressable>
  );
}

export function ProfileScreen() {
  const auth = useAuth();
  const onScroll = useTabBarScroll();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const [editing, setEditing] = useState(false);
  const [notificationsExpanded, setNotificationsExpanded] = useState(false);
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
      <StatusBar style="dark" />
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
      >
        <View style={[styles.header, { paddingTop: insets.top + 12 }]}>
          <Text accessibilityRole="header" style={styles.pageTitle}>Profil</Text>
          <Text style={styles.pageSubtitle}>Akun dan preferensi TechLab kamu.</Text>
        </View>
        <View style={styles.accountCard}>
          <View style={styles.accountAvatar}>
            <Text style={styles.accountInitials}>{initialsFor(auth.profile.name)}</Text>
          </View>
          <View style={styles.accountCopy}>
            <Text style={styles.accountName}>{auth.profile.name}</Text>
            <Text style={styles.accountEmail}>{auth.account?.email}</Text>
            <View style={styles.rolePill}><Text style={styles.rolePillText}>{roleLabels[auth.profile.role]}</Text></View>
          </View>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionLabel}>AKUN</Text>
          <View style={styles.menuGroup}>
            <ProfileMenuRow title="Kelola profil" subtitle="Nama lengkap dan NIM / ID" icon="user" expanded={editing} onPress={() => setEditing(!editing)} />
            <View style={styles.divider} />
            <ProfileMenuRow title="Notifikasi" subtitle="Pemberitahuan dan pengaturan perangkat" icon="bell" expanded={notificationsExpanded} onPress={() => setNotificationsExpanded(!notificationsExpanded)} />
          </View>
        </View>

        {editing && <View style={styles.card}>
        <Text style={styles.role}>Edit profil</Text>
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
        <ActionButton
          title={busy ? 'Memproses…' : 'Simpan perubahan'}
          disabled={busy || !canSave}
          onPress={() => {
            void save();
          }}
        />
      </View>}
      {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
      {!!success && <Text accessibilityLiveRegion="polite" style={styles.success}>{success}</Text>}
      {notificationsExpanded && <NotificationSettings />}
      {(auth.profile.role === 'praktikan' || auth.isLabAdmin) && (
        <View style={styles.section}>
          <Text style={styles.sectionLabel}>AKTIVITAS</Text>
          <View style={styles.menuGroup}>
      {auth.profile.role === 'praktikan' && (
          <ProfileMenuRow
            testID="profile-open-bills"
            title="Tagihan & pembayaran"
            subtitle="Denda dan riwayat transaksi"
            icon="bill"
            onPress={() => router.push('/tagihan')}
          />
      )}
      {auth.isLabAdmin && (
          <ProfileMenuRow
            testID="profile-open-aslab-dashboard"
            title="Dashboard Aslab"
            subtitle="Ringkasan lab, kegiatan, dan pemasukan"
            icon="dashboard"
            onPress={() => router.push('/dashboard-aslab')}
          />
      )}
          </View>
        </View>
      )}
      <View style={styles.menuGroup}>
        <ProfileMenuRow title="Keluar dari akun" icon="logout" danger disabled={busy} onPress={() => setConfirmLogout(true)} />
      </View>
      <Text style={styles.brandFooter}>TechLab<Text style={styles.brandDot}>.</Text></Text>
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
  header: {
    paddingBottom: 4,
    gap: 4,
  },
  pageTitle: { color: colors.navy, fontSize: 26, lineHeight: 34, fontWeight: '800' },
  pageSubtitle: { color: colors.muted, fontSize: 13, lineHeight: 20 },
  accountCard: {
    backgroundColor: colors.blue,
    borderRadius: 24,
    padding: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
  },
  accountAvatar: { width: 60, height: 60, borderRadius: 22, backgroundColor: colors.lime, alignItems: 'center', justifyContent: 'center' },
  accountInitials: { color: colors.navy, fontSize: 22, fontWeight: '800' },
  accountCopy: { flex: 1, gap: 4 },
  accountName: { color: colors.white, fontSize: 18, lineHeight: 25, fontWeight: '800' },
  accountEmail: { color: colors.onBlue, fontSize: 12, lineHeight: 18 },
  rolePill: { alignSelf: 'flex-start', backgroundColor: colors.lime, paddingHorizontal: 10, paddingVertical: 4, borderRadius: 20, marginTop: 5 },
  rolePillText: { color: colors.navy, fontSize: 10, fontWeight: '800' },
  section: { gap: 8, marginTop: 6 },
  sectionLabel: { color: colors.muted, fontSize: 11, fontWeight: '800', letterSpacing: 1.2, marginLeft: 8 },
  menuGroup: { backgroundColor: colors.white, borderRadius: 22, borderWidth: 1, borderColor: colors.line, overflow: 'hidden' },
  menuRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, paddingVertical: 16, minHeight: 72, gap: 12 },
  menuIcon: { width: 36, height: 36, borderRadius: 12, backgroundColor: colors.paleBlue, alignItems: 'center', justifyContent: 'center' },
  menuIconDanger: { backgroundColor: colors.peach },
  menuCopy: { flex: 1, gap: 3 },
  menuTitle: { color: colors.navy, fontSize: 14, fontWeight: '700', lineHeight: 20 },
  menuSubtitle: { color: colors.muted, fontSize: 11, lineHeight: 17 },
  chevron: { color: colors.blue, fontSize: 24, lineHeight: 28 },
  divider: { height: 1, backgroundColor: colors.line, marginLeft: 64, marginRight: 16 },
  dangerText: { color: colors.danger },
  pressed: { backgroundColor: colors.paleBlue },
  disabled: { opacity: 0.5 },
  brandFooter: { textAlign: 'center', color: colors.blue, fontSize: 16, fontWeight: '800', marginTop: 8 },
  brandDot: { color: colors.success },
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
