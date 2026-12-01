import { useState } from 'react';
import { ActionButton } from '../../components/ActionButton';
import { Text } from '../../components/Text';
import { useAuth } from '../auth/AuthProvider';
import { classifySavedPermission } from './classification-service';
import { permissionError, type Permission } from './model';
import { InfoCard, ui } from './ui';

export function PermissionAiRetry({ item, cached }: { item: Permission; cached: boolean }) {
  const { profile } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (!profile || profile.uid !== item.userId ||
      (item.aiStatus === 'completed' && item.aiSentiment != null) ||
      (item.status !== 'pending' && item.aiStatus !== 'processing')) return null;
  async function retry() {
    if (busy || !profile) return;
    setBusy(true); setMessage('');
    try {
      const started = await classifySavedPermission(item.id, profile, item.reason);
      if (!started) setMessage('Analisis masih berjalan atau hasil sudah tersedia. Tunggu pembaruan status.');
    } catch (error) { setMessage(permissionError(error)); }
    finally { setBusy(false); }
  }
  return (
    <InfoCard label="TINDAK LANJUT ANALISIS LOKAL">
      <Text style={ui.copy}>
        Kamu dapat menjalankan ulang prediksi di perangkat. Teks alasan tidak dikirim ke layanan
        AI eksternal.
      </Text>
      <ActionButton
        title={busy ? 'Menganalisis alasan…' : 'Coba analisis lagi'}
        disabled={busy || cached}
        testID="permission-ai-retry"
        onPress={() => { void retry(); }}
      />
      {!!message && <Text accessibilityRole="alert" style={ui.copy}>{message}</Text>}
    </InfoCard>
  );
}
