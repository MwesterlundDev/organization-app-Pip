/** Read at build time from apps/mobile/.env (see .env.example). Nothing personal lives in the repo. */
export const apiUrl = process.env.EXPO_PUBLIC_API_URL?.replace(/\/+$/, '') ?? '';
export const googleIosClientId = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID ?? '';

export const isConfigured = apiUrl !== '' && googleIosClientId !== '';

/** Google sends iOS sign-ins back to the client id written backwards, as a URL scheme. */
export const googleRedirectUri = `com.googleusercontent.apps.${googleIosClientId.replace(
  '.apps.googleusercontent.com',
  '',
)}:/oauthredirect`;
