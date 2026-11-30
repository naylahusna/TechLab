import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { colors } from '../theme/tokens';
import { ActionButton } from './ActionButton';
import { Text } from './Text';

type Props = {
  visible: boolean;
  title: string;
  message: string;
  eyebrow?: string;
  tone?: 'danger' | 'warning' | 'info';
  buttonLabel?: string;
  onClose: () => void;
};

export function NoticeModal({
  visible,
  title,
  message,
  eyebrow = 'PERHATIAN',
  tone = 'danger',
  buttonLabel = 'Mengerti',
  onClose,
}: Props) {
  const palette =
    tone === 'warning'
      ? { badgeBg: colors.peach, badgeText: '#8C4310', icon: '!' }
      : tone === 'info'
        ? { badgeBg: colors.paleBlue, badgeText: colors.blue, icon: 'i' }
        : { badgeBg: '#FCE8E8', badgeText: colors.danger, icon: '!' };

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      onRequestClose={onClose}
      statusBarTranslucent
    >
      <View style={styles.overlay}>
        <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />
        <View accessibilityViewIsModal style={styles.dialog}>
          <ScrollView contentContainerStyle={styles.sheet}>
            <View style={styles.topRow}>
              <View style={[styles.iconCircle, { backgroundColor: palette.badgeBg }]}>
                <Text style={[styles.iconText, { color: palette.badgeText }]}>{palette.icon}</Text>
              </View>
              <View style={[styles.eyebrowPill, { backgroundColor: palette.badgeBg }]}>
                <Text style={[styles.eyebrowText, { color: palette.badgeText }]}>{eyebrow}</Text>
              </View>
            </View>
            <Text accessibilityRole="header" style={styles.title}>
              {title}
            </Text>
            <Text accessibilityRole="alert" style={styles.message}>
              {message}
            </Text>
            <ActionButton title={buttonLabel} onPress={onClose} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: '#20251F80',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  dialog: {
    width: '100%',
    maxWidth: 420,
    maxHeight: '85%',
    backgroundColor: colors.white,
    borderRadius: 28,
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 20,
    shadowOffset: { width: 0, height: 10 },
    elevation: 10,
  },
  sheet: { padding: 24, gap: 14 },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconText: {
    fontSize: 18,
    fontWeight: '800',
  },
  eyebrowPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
  },
  eyebrowText: {
    fontSize: 10,
    letterSpacing: 1.2,
    fontWeight: '800',
  },
  title: { color: colors.navy, fontSize: 21, fontWeight: '800', lineHeight: 28 },
  message: { color: colors.muted, fontSize: 14, lineHeight: 22, marginBottom: 6 },
});
