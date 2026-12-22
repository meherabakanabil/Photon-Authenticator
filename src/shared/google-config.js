// The OAuth client ID from your own Google Cloud project. It is not a secret.
// docs/google-drive-setup.md explains how to get one. Until it is filled in,
// Photon says that Google sign-in is not set up.
export const GOOGLE_CLIENT_ID = "421312740157-cn9k2tr3v1naj5k69t2e69tbt3nbilhr.apps.googleusercontent.com";

// Only Photon's own hidden folder in Google Drive. Photon cannot see any other file.
export const GOOGLE_DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.appdata";

export function isGoogleSignInConfigured(clientId = GOOGLE_CLIENT_ID) {
  return /^[\w-]+\.apps\.googleusercontent\.com$/.test(clientId);
}
