import { Image, StyleSheet, View } from 'react-native';

// Selected portraits in the supplied 736 × 873 illustration sheet.
// Clip the source at display time to keep the original artwork intact.
const portraits = {
  aslab: { x: 1, y: 304, width: 207, height: 273 },
  praktikan: { x: 0, y: 601, width: 213, height: 272 },
  asprak: { x: 231, y: 601, width: 243, height: 272 },
} as const;

export function RoleAvatar({ role, size = 40 }: { role: string; size?: number }) {
  const key = role === 'admin' || role === 'Aslab'
    ? 'aslab'
    : role === 'praktikan' || role === 'Praktikan' ? 'praktikan' : 'asprak';
  const portrait = portraits[key];
  const scale = size / portrait.width;
  const verticalCrop = (portrait.height - portrait.width) / 2;
  return (
    <View
      accessible={false}
      importantForAccessibility="no-hide-descendants"
      style={[styles.frame, { width: size, height: size, borderRadius: size * 0.34 }]}
    >
      <Image
        source={require('../../assets/role-avatars.png')}
        resizeMode="stretch"
        style={{
          position: 'absolute', width: 736 * scale, height: 873 * scale,
          left: -portrait.x * scale, top: -(portrait.y + verticalCrop) * scale,
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({ frame: { overflow: 'hidden', flexShrink: 0 } });
