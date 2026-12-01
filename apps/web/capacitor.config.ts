import type { CapacitorConfig } from '@capacitor/cli';

/**
 * Native shell for the web app. The same build runs inside a WKWebView, served from capacitor://localhost,
 * so everything still happens on the device. Build it with `npm run ios:build` (see apps/web/ios/README.md).
 */
const config: CapacitorConfig = {
  // Placeholder. Change to a reverse-domain ID you own before using TestFlight or the App Store.
  appId: 'com.signalremover.app',
  appName: 'Signal Remover',
  webDir: 'dist-native',
  ios: {
    // The page handles safe areas itself (viewport-fit=cover + env(safe-area-inset-*)).
    contentInset: 'never',
    backgroundColor: '#f8fafc',
  },
};

export default config;
