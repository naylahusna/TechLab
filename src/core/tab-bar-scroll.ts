import { createContext, useContext } from 'react';
import type { NativeScrollEvent, NativeSyntheticEvent } from 'react-native';

export type TabBarScrollHandler = (
  event: NativeSyntheticEvent<NativeScrollEvent>,
) => void;

export const tabBarScrollContext = createContext<TabBarScrollHandler | null>(null);

export function useTabBarScroll(): TabBarScrollHandler | undefined {
  return useContext(tabBarScrollContext) ?? undefined;
}
