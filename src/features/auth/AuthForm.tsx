import { useState } from 'react';
import { router } from 'expo-router';
import { KeyboardAvoidingView, Platform, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { SelectionLayout } from '../../components/SelectionLayout';
import { Text } from '../../components/Text';
import { ActionButton } from '../../components/ActionButton';
import { colors, controls } from '../../theme/tokens';
import { useAuth } from './AuthProvider';
import { authErrorMessage, type RegistrationRole } from './model';

export function FormField({
  label,
  value,
  onChangeText,
  password = false,
  email = false,
  editable = true,
  maxLength = 100,
}: {
  label: string;
  value: string;
  onChangeText: (value: string) => void;
  password?: boolean;
  email?: boolean;
  editable?: boolean;
  maxLength?: number;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        editable={editable}
        secureTextEntry={password}
        autoCapitalize={email || password ? 'none' : 'words'}
        autoCorrect={!email && !password}
        keyboardType={email ? 'email-address' : 'default'}
        autoComplete={email ? 'email' : password ? 'current-password' : 'off'}
        maxLength={maxLength}
        style={styles.input}
      />
    </View>
  );
}

export function AuthForm({ mode }: { mode: 'login' | 'register' | 'register-asprak' | 'complete' }) {
  const auth = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [completionRole, setCompletionRole] = useState<RegistrationRole>('praktikan');
  const register = mode === 'register' || mode === 'register-asprak';
  const role: RegistrationRole = mode === 'complete' ? completionRole
    : mode === 'register-asprak' ? 'calon_asprak' : 'praktikan';
  const applying = role === 'calon_asprak';
  const complete = mode === 'complete';
  async function submit() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      if (register && password !== confirmation)
        throw new Error('Konfirmasi password tidak sesuai.');
      if (complete) await auth.completeProfile({ name, number }, role);
      else if (register) await auth.register(email, password, { name, number }, role);
      else await auth.login(email, password);
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }
  async function resetPassword() {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await auth.resetPassword(email);
      setNotice('Jika email terdaftar, tautan untuk mengatur ulang kata sandi akan dikirim.');
    } catch (cause) {
      setError(authErrorMessage(cause));
    } finally {
      setBusy(false);
    }
  }

  return (
    <SelectionLayout
      title={
        complete
          ? 'Satu langkah lagi.'
          : register
            ? (applying ? 'Daftar sebagai Asprak' : 'Daftar sebagai Praktikan')
            : 'Selamat datang kembali.'
      }
      subtitle={
        complete
          ? 'Lengkapi profil agar kegiatan praktikum terhubung dengan akunmu.'
          : register
            ? (applying
              ? 'Daftar akun Asprak. Jika Aslab sudah mendaftarkan NIM dan email kamu ke kelas, akses langsung aktif otomatis.'
              : 'Buat akun praktikan dan ikuti kegiatan kelasmu.')
            : 'Masuk untuk melanjutkan kegiatan praktikum kamu.'
      }
      eyebrow={complete ? 'PROFIL AKUN' : register ? 'BUAT AKUN TECHLAB' : 'MASUK KE TECHLAB'}
      storyTitle={'Praktikum rapi.\nSemua terhubung.'}
      storyDescription="Jadwal, presensi, dan pengajuan izin dalam satu ruang. Terhubung untuk praktikan dan asisten."
      footer="Akun dilindungi Firebase Authentication. Peran ditetapkan oleh pengelola."
    >
      <KeyboardAvoidingView
        style={styles.screen}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.card}>
          <Text style={styles.copy}>
            {complete
              ? `Akun ${auth.account?.email ?? ''} sudah tersedia. Lengkapi profil untuk melanjutkan.`
              : 'Kelola kegiatan praktikum dengan akun TechLab kamu.'}
          </Text>
          {(register || complete) && (
            <>
              <FormField
                label="Nama lengkap"
                value={name}
                onChangeText={setName}
                editable={!busy}
              />
              <FormField
                label="NIM / ID"
                value={number}
                onChangeText={setNumber}
                editable={!busy}
                maxLength={32}
              />
              <Text style={styles.copy}>
                {applying
                  ? 'Gunakan email dan NIM yang didaftarkan Aslab agar otomatis masuk ke kelas, atau gunakan email berbeda dengan NIM Praktikan jika mengajukan manual.'
                  : 'Akun ini digunakan untuk mengikuti praktikum.'}
              </Text>
            </>
          )}
          {!complete && (
            <>
              <FormField
                label="Email"
                value={email}
                onChangeText={setEmail}
                email
                editable={!busy}
                maxLength={254}
              />
              <FormField
                label="Password"
                value={password}
                onChangeText={setPassword}
                password
                editable={!busy}
                maxLength={4096}
              />
              {mode === 'login' && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Lupa kata sandi"
                  disabled={busy}
                  onPress={() => void resetPassword()}
                  style={({ pressed }) => [styles.forgotLink, pressed && !busy && styles.pressed]}
                >
                  <Text style={styles.linkText}>Lupa kata sandi?</Text>
                </Pressable>
              )}
              {register && (
                <FormField
                  label="Konfirmasi password"
                  value={confirmation}
                  onChangeText={setConfirmation}
                  password
                  editable={!busy}
                  maxLength={4096}
                />
              )}
            </>
          )}
          {!!error && (
            <Text accessibilityRole="alert" style={styles.error}>
              {error}
            </Text>
          )}
          {!!notice && <Text accessibilityLiveRegion="polite" style={styles.copy}>{notice}</Text>}
          <ActionButton
            title={busy ? 'Memproses…' : complete ? 'Simpan profil' : register ? 'Daftar' : 'Masuk'}
            disabled={busy}
            onPress={() => {
              void submit();
            }}
          />
          {mode === 'login' && (
            <>
              <ActionButton
                secondary
                disabled={busy}
                title="Belum punya akun? Daftar"
                onPress={() => router.replace('/register')}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Daftar sebagai Asprak"
                disabled={busy}
                onPress={() => router.replace('/register-asprak')}
                style={({ pressed }) => [styles.outlineButton, pressed && !busy && styles.pressed]}
              >
                <Text style={styles.outlineButtonText}>Daftar sebagai Asprak</Text>
              </Pressable>
            </>
          )}
          {mode === 'register' && (
            <ActionButton
              secondary
              disabled={busy}
              title="Sudah punya akun TechLab? Masuk"
              onPress={() => router.replace('/')}
            />
          )}
          {mode === 'register-asprak' && (
            <View style={styles.asprakFooter}>
              <Text style={styles.copy}>
                Pernah jadi Asprak? Masuk dengan akun lama di halaman Login untuk mengajukan kembali.
              </Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Kembali ke halaman Masuk"
                disabled={busy}
                onPress={() => router.replace('/')}
                style={({ pressed }) => [styles.backLoginLink, pressed && !busy && styles.pressed]}
              >
                <Text style={styles.linkText}>← Kembali ke Masuk</Text>
              </Pressable>
            </View>
          )}
          {complete && (
            <ActionButton secondary disabled={busy}
              title={applying ? 'Lengkapi sebagai Praktikan' : 'Lengkapi sebagai Asprak'}
              onPress={() => setCompletionRole(applying ? 'praktikan' : 'calon_asprak')} />
          )}
          {complete && (
            <ActionButton
              secondary
              disabled={busy}
              title="Keluar"
              onPress={() => {
                setError('');
                void auth.logout().catch((cause) => setError(authErrorMessage(cause)));
              }}
            />
          )}
        </View>
      </KeyboardAvoidingView>
    </SelectionLayout>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.background },
  scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
  card: {
    width: '100%',
    alignSelf: 'center',
    gap: 18,
    backgroundColor: colors.white,
  },
  brand: { color: colors.blue, fontSize: 28, fontWeight: '800' },
  title: { color: colors.navy, fontSize: 23, fontWeight: '800' },
  copy: { color: colors.muted, fontSize: 13, lineHeight: 21 },
  field: { gap: 8 },
  label: { color: colors.navy, fontSize: 13, fontWeight: '700' },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 14,
    padding: 14,
    minHeight: controls.fieldHeight,
    fontSize: 16,
    color: colors.navy,
    backgroundColor: colors.background,
    fontFamily: 'Nunito',
  },
  error: { color: colors.danger, lineHeight: 21 },
  forgotLink: {
    alignSelf: 'flex-end',
    marginTop: -10,
    paddingVertical: 4,
    paddingHorizontal: 2,
  },
  linkText: {
    color: colors.blue,
    fontSize: 13,
    fontWeight: '700',
  },
  outlineButton: {
    borderWidth: 1,
    borderColor: '#D5DCE6',
    borderRadius: 24,
    minHeight: controls.actionHeight,
    padding: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#EFF2F6',
  },
  outlineButtonText: {
    color: colors.navy,
    fontSize: 15,
    fontWeight: '700',
  },
  asprakFooter: { gap: 8 },
  backLoginLink: { alignSelf: 'flex-start', paddingVertical: 4 },
  pressed: { opacity: 0.7 },
});
