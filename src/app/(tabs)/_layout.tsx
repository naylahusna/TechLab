import { useCallback, useRef, useState } from 'react';
import { Redirect, Tabs, usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TabIcon } from '../../components/TabIcon';
import { navigationFor } from '../../core/navigation';
import { useRole } from '../../core/role-context';
import { colors, radius, spacing, typography } from '../../theme/tokens';
import { tabBarScrollContext } from '../../core/tab-bar-scroll';

export const unstable_settings = { anchor: 'jadwal' };

export default function TabsLayout() {
  const { currentUser } = useRole();
  const insets = useSafeAreaInsets();
  const pathname = usePathname();
  const [tabBarVisible, setTabBarVisible] = useState(true);
  const tabBarVisibleRef = useRef(true);
  const lastScrollOffset = useRef(0);

  const handleScroll = useCallback((event: { nativeEvent: { contentOffset: { y: number } } }) => {
    const offset = Math.max(0, event.nativeEvent.contentOffset.y);
    const delta = offset - lastScrollOffset.current;
    if (offset <= 4 || delta < -4) {
      if (!tabBarVisibleRef.current) {
        tabBarVisibleRef.current = true;
        setTabBarVisible(true);
      }
    } else if (delta > 4 && tabBarVisibleRef.current) {
      tabBarVisibleRef.current = false;
      setTabBarVisible(false);
    }
    lastScrollOffset.current = offset;
  }, []);
  if (!currentUser) return <Redirect href="/" />;
  const isAdmin = currentUser.role === 'admin';
  const isAssistant = currentUser.role === 'asisten';
  const isPractitioner = currentUser.role === 'praktikan';
  if (isAdmin && ['/jadwal', '/catatan', '/izin', '/tagihan'].includes(pathname)) {
    return <Redirect href="/kelola-pengguna" />;
  }
  if (
    !isAdmin &&
    ['/dashboard-aslab', '/kelola-kelas', '/kelola-pengguna', '/lokasi'].includes(pathname)
  ) {
    return <Redirect href="/jadwal" />;
  }
  if (!isPractitioner && pathname === '/tagihan') {
    return <Redirect href="/jadwal" />;
  }
  const navigation = navigationFor(currentUser.role);
  return (
    <tabBarScrollContext.Provider value={handleScroll}>
      <Tabs
        backBehavior={isAdmin ? 'history' : 'initialRoute'}
        key={`${currentUser.role}-${currentUser.id}`}
        screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: colors.navy,
        tabBarInactiveTintColor: colors.muted,
        tabBarAllowFontScaling: false,
        tabBarItemStyle: {
          flex: 1,
          minWidth: 0,
          paddingHorizontal: 1,
        },
        tabBarLabelStyle: {
          fontFamily: typography.family,
          fontSize: 10,
          lineHeight: 13,
          fontWeight: '700',
          marginTop: 3,
        },
          tabBarStyle: {
            height: 74 + insets.bottom,
            paddingBottom: Math.max(insets.bottom, spacing.sm),
            paddingTop: spacing.sm,
            paddingHorizontal: spacing.xs,
            backgroundColor: colors.white,
            borderTopColor: colors.line,
            borderTopLeftRadius: radius.xl,
            borderTopRightRadius: radius.xl,
            transform: [{ translateY: tabBarVisible ? 0 : 90 + insets.bottom }],
          },
          sceneStyle: { backgroundColor: colors.background },
        }}
      >
      <Tabs.Screen
        name="dashboard-aslab"
        options={{
          title: 'Dasbor',
          href: isAdmin ? undefined : null,
          tabBarButtonTestID: 'tab-dashboard-aslab',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="dashboard" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="jadwal"
        options={{
          title: navigation.jadwal.label,
          href: isAdmin ? null : undefined,
          tabBarButtonTestID: 'tab-jadwal',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="jadwal" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="kelola-kelas"
        options={{
          title: 'Kelas',
          href: isAdmin ? undefined : null,
          tabBarButtonTestID: 'tab-kelola-kelas',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="kelas" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="catatan"
        options={{
          title: navigation.catatan.label,
          href: isAdmin ? null : undefined,
          tabBarButtonTestID: 'tab-catatan',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="catatan" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="izin"
        options={{
          title: 'Izin',
          href: isAssistant ? undefined : null,
          tabBarButtonTestID: 'tab-izin',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="izin" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="tagihan"
        options={{
          title: 'Tagihan',
          href: isPractitioner ? undefined : null,
          tabBarButtonTestID: 'tab-tagihan',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="tagihan" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="kelola-pengguna"
        options={{
          title: 'Pengguna',
          href: isAdmin ? undefined : null,
          tabBarButtonTestID: 'tab-kelola-pengguna',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="users" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="lokasi"
        options={{
          title: 'Lab',
          href: isAdmin ? undefined : null,
          tabBarButtonTestID: 'tab-lokasi',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="lab" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="maps"
        options={{
          title: 'Maps',
          tabBarButtonTestID: 'tab-maps',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="maps" color={color} selected={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="profil"
        options={{
          title: navigation.profil.label,
          tabBarButtonTestID: 'tab-profil',
          tabBarIcon: ({ color, focused }) => (
            <TabIcon kind="profil" color={color} selected={focused} />
          ),
        }}
      />
      </Tabs>
    </tabBarScrollContext.Provider>
  );
}
