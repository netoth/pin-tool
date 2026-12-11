import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.pintool.app',
  appName: 'pin tool',
  webDir: 'dist',
  backgroundColor: '#0d0d0d',
  server: {
    androidScheme: 'https',
  },
  android: {
    backgroundColor: '#0d0d0d',
  },
};

export default config;
