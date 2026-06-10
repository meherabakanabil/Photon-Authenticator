import { CLOUD_PROVIDERS } from "./constants.js";

export function getCloudProvider(providerId) {
  const provider = CLOUD_PROVIDERS[providerId];
  if (!provider) throw new Error("Unknown cloud provider.");
  return provider;
}

export async function connectCloudProvider(providerId) {
  const provider = getCloudProvider(providerId);
  if (!provider.clientId) {
    throw new Error(`${provider.name} requires an OAuth client ID before it can connect.`);
  }
  if (!globalThis.chrome?.identity?.launchWebAuthFlow) {
    throw new Error("Chrome identity permission is required to connect cloud backup.");
  }

  const redirectUri = chrome.identity.getRedirectURL(`${providerId}/callback`);
  const authUrl = buildAuthUrl(provider, redirectUri);
  const responseUrl = await chrome.identity.launchWebAuthFlow({ url: authUrl, interactive: true });
  const url = new URL(responseUrl);
  const code = url.searchParams.get("code");
  if (!code) throw new Error("Cloud provider did not return an authorization code.");
  const token = await exchangeCode(provider, redirectUri, code);
  return {
    connected: true,
    encryptedToken: token.access_token || "",
    refreshToken: token.refresh_token || "",
    lastBackupAt: 0,
    status: "Connected"
  };
}

export async function uploadEncryptedBackup(providerId, providerState, encryptedBackup) {
  const provider = getCloudProvider(providerId);
  if (!providerState?.connected || !providerState.encryptedToken) {
    throw new Error(`${provider.name} is not connected.`);
  }
  if (providerId === "googleDrive") return uploadGoogleDrive(provider, providerState, encryptedBackup);
  if (providerId === "oneDrive") return uploadOneDrive(provider, providerState, encryptedBackup);
  if (providerId === "dropbox") return uploadDropbox(provider, providerState, encryptedBackup);
  throw new Error("Unsupported provider.");
}

export function disconnectCloudProvider() {
  return { connected: false, encryptedToken: "", refreshToken: "", lastBackupAt: 0, status: "Disconnected" };
}

function buildAuthUrl(provider, redirectUri) {
  const params = new URLSearchParams({
    client_id: provider.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: provider.scopes.join(" "),
    access_type: "offline",
    prompt: "consent"
  });
  if (provider.id === "dropbox") params.set("token_access_type", "offline");
  return `${provider.authUrl}?${params.toString()}`;
}

async function exchangeCode(provider, redirectUri, code) {
  const body = new URLSearchParams({
    client_id: provider.clientId,
    code,
    redirect_uri: redirectUri,
    grant_type: "authorization_code"
  });
  const response = await fetch(provider.tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body
  });
  if (!response.ok) throw new Error(`${provider.name} token exchange failed.`);
  return response.json();
}

async function uploadGoogleDrive(provider, providerState, encryptedBackup) {
  const metadata = { name: "photon-authenticator-backup.json.enc", mimeType: "application/json" };
  const boundary = `photon-${crypto.randomUUID()}`;
  const body = [
    `--${boundary}`,
    "Content-Type: application/json; charset=UTF-8",
    "",
    JSON.stringify(metadata),
    `--${boundary}`,
    "Content-Type: application/json",
    "",
    JSON.stringify(encryptedBackup),
    `--${boundary}--`
  ].join("\r\n");
  return checkedFetch(provider.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${providerState.encryptedToken}`,
      "Content-Type": `multipart/related; boundary=${boundary}`
    },
    body
  }, provider.name);
}

async function uploadOneDrive(provider, providerState, encryptedBackup) {
  return checkedFetch(provider.uploadUrl, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${providerState.encryptedToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(encryptedBackup)
  }, provider.name);
}

async function uploadDropbox(provider, providerState, encryptedBackup) {
  return checkedFetch(provider.uploadUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${providerState.encryptedToken}`,
      "Dropbox-API-Arg": JSON.stringify({ path: "/photon-authenticator-backup.json.enc", mode: "overwrite" }),
      "Content-Type": "application/octet-stream"
    },
    body: JSON.stringify(encryptedBackup)
  }, provider.name);
}

async function checkedFetch(url, options, providerName) {
  const response = await fetch(url, options);
  if (!response.ok) throw new Error(`${providerName} backup upload failed.`);
  return response.json().catch(() => ({}));
}
