import type { ExpoConfig } from 'expo/config';

/**
 * Personal values come from the environment, never from this file, because the repo is public.
 * Put them in apps/mobile/.env (see .env.example). Expo loads that file automatically.
 */
const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

// Google redirects iOS sign-ins to the client id written backwards, as a URL scheme.
const googleScheme = googleIosClientId
  ? `com.googleusercontent.apps.${googleIosClientId.replace('.apps.googleusercontent.com', '')}`
  : undefined;

const config: ExpoConfig = {
  name: 'Pip',
  slug: 'pip',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  scheme: googleScheme ? ['pip', googleScheme] : 'pip',
  ios: {
    bundleIdentifier: 'com.markwesterlund.pip',
    // Your Apple team id, so Xcode can sign without asking. Optional: set APPLE_TEAM_ID in your shell.
    ...(process.env.APPLE_TEAM_ID ? { appleTeamId: process.env.APPLE_TEAM_ID } : {}),
    supportsTablet: false,
    infoPlist: {
      ITSAppUsesNonExemptEncryption: false,
      NSAlarmKitUsageDescription:
        'Pip rings an alarm when a 25 or 45 minute timer ends, so you don’t lose track of time.',
    },
  },
  plugins: [
    'expo-sqlite',
    'expo-secure-store',
    'expo-web-browser',
    './plugins/withSiriCapture',
    [
      'expo-speech-recognition',
      {
        microphonePermission:
          'Pip listens when you tap the mic, so you can say a task instead of typing it.',
        speechRecognitionPermission:
          'Pip turns what you say into text. This happens on your phone when it can.',
      },
    ],
  ],
};

export default config;
