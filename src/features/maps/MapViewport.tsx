import { Asset } from 'expo-asset';
import * as FileSystem from 'expo-file-system/legacy';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Linking, View } from 'react-native';
import { WebView } from 'react-native-webview';

import { mapDocument } from './map-document';
import { readMapEvent, type MapState, type MapViewportProps } from './map-viewport-model';

const attributionUrls = new Set([
  'https://openfreemap.org/',
  'https://www.openmaptiles.org/',
  'https://www.openstreetmap.org/copyright',
]);
function sendState(view: WebView<unknown>, state: MapState) {
  const serialized = JSON.stringify(state).replace(/</g, '\\u003c');
  view.injectJavaScript(`window.techLabUpdateMap?.(${serialized}); true;`);
}

export function MapViewport({ state, onSelect }: MapViewportProps) {
  const view = useRef<WebView<unknown>>(null);
  const ready = useRef(false);
  const [markerImageSrc, setMarkerImageSrc] = useState<string | null>(null);
  const source = useMemo(
    () => ({ html: mapDocument(markerImageSrc ?? '') }),
    [markerImageSrc],
  );

  useEffect(() => {
    let active = true;
    void Asset.fromModule(require('../../../assets/techlab-map-marker.png'))
      .downloadAsync()
      .then((asset) => FileSystem.readAsStringAsync(asset.localUri!, {
        encoding: FileSystem.EncodingType.Base64,
      }))
      .then((base64) => { if (active) setMarkerImageSrc(`data:image/png;base64,${base64}`); })
      .catch(() => { if (active) setMarkerImageSrc(''); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (ready.current && view.current) sendState(view.current, state);
  }, [state]);

  if (markerImageSrc === null) {
    return <View style={{ flex: 1, justifyContent: 'center' }}><ActivityIndicator /></View>;
  }

  return (
    <WebView<unknown>
      ref={view}
      accessibilityLabel="Peta laboratorium"
      applicationNameForUserAgent="TechLab/1.0 (https://github.com/naylahusna/TechLab)"
      originWhitelist={['*']}
      onLoadStart={() => { ready.current = false; }}
      onShouldStartLoadWithRequest={({ url }) => {
        if (attributionUrls.has(url)) void Linking.openURL(url).catch(() => undefined);
        return url === 'about:blank';
      }}
      onOpenWindow={({ nativeEvent: { targetUrl } }) => {
        if (attributionUrls.has(targetUrl)) void Linking.openURL(targetUrl).catch(() => undefined);
      }}
      onMessage={({ nativeEvent }) => {
        let message: unknown;
        try {
          message = JSON.parse(nativeEvent.data);
        } catch {
          return;
        }
        const event = readMapEvent(message);
        if (event?.type === 'ready' && view.current) {
          ready.current = true;
          sendState(view.current, state);
        }
        if (event?.type === 'select') onSelect(event.id);
      }}
      source={source}
      style={{ flex: 1 }}
    />
  );
}
