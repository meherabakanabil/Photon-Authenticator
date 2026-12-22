import { signInRedirectUrl } from "../shared/browser.js";
import { GOOGLE_CLIENT_ID, GOOGLE_DRIVE_SCOPE, isGoogleSignInConfigured } from "../shared/google-config.js";

// Google sign-in and the few Google Drive calls that Photon needs. All files are in the
// "appDataFolder", a hidden folder that belongs to Photon.

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const API_URL = "https://www.googleapis.com/drive/v3";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3";
const FILE_NAME = "photon-backup.json";
const REQUEST_TIMEOUT_MS = 30000;

export class SignInNeededError extends Error {
  constructor(message = "Sign in to Google again to keep syncing.") {
    super(message);
    this.name = "SignInNeededError";
  }
}

export class DriveError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "DriveError";
    this.status = status;
  }
}

export async function signIn({ interactive, email = "" }) {
  if (!isGoogleSignInConfigured()) throw new Error("Google sign-in is not set up in this copy of Photon yet.");
  const state = crypto.randomUUID();
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: signInRedirectUrl(),
    response_type: "token",
    scope: GOOGLE_DRIVE_SCOPE,
    prompt: interactive ? "select_account" : "none",
    state
  });
  if (email) params.set("login_hint", email);

  let redirect;
  try {
    redirect = await chrome.identity.launchWebAuthFlow({ url: `${AUTH_URL}?${params}`, interactive });
  } catch (error) {
    if (globalThis.navigator?.onLine === false || /could not be loaded/i.test(error?.message || "")) {
      throw new DriveError("Could not reach Google. Check your internet connection.");
    }
    if (interactive) throw new Error("Google sign-in was canceled.");
    throw new SignInNeededError();
  }

  const result = new URLSearchParams(new URL(redirect || "about:blank").hash.slice(1));
  if (result.get("state") !== state || !result.get("access_token")) {
    if (interactive) throw new Error("Google sign-in was canceled.");
    throw new SignInNeededError();
  }
  if (!String(result.get("scope") || "").split(" ").includes(GOOGLE_DRIVE_SCOPE)) {
    throw new SignInNeededError("Photon needs the Google Drive permission to back up your accounts.");
  }
  return {
    value: result.get("access_token"),
    expiresAt: Date.now() + (Number(result.get("expires_in")) || 3600) * 1000
  };
}

export async function getAccountEmail(token) {
  const about = await requestJson(token, `${API_URL}/about?fields=user(emailAddress)`);
  return String(about?.user?.emailAddress || "");
}

// Oldest first, so that every device picks the same file if there is ever more than one.
export async function listBackupFiles(token) {
  const params = new URLSearchParams({
    spaces: "appDataFolder",
    q: `name = '${FILE_NAME}'`,
    orderBy: "createdTime",
    pageSize: "100",
    fields: "files(id,md5Checksum,createdTime)"
  });
  const list = await requestJson(token, `${API_URL}/files?${params}`);
  return [...(list?.files || [])].sort((first, second) => (
    String(first.createdTime).localeCompare(String(second.createdTime)) || String(first.id).localeCompare(String(second.id))
  ));
}

// Null when the file no longer exists.
export async function getBackupFile(token, fileId) {
  try {
    return await requestJson(token, `${API_URL}/files/${encodeURIComponent(fileId)}?fields=id,md5Checksum`);
  } catch (error) {
    if (error.status === 404) return null;
    throw error;
  }
}

export async function downloadBackupFile(token, fileId) {
  const response = await request(token, `${API_URL}/files/${encodeURIComponent(fileId)}?alt=media`);
  return response.text();
}

export async function createBackupFile(token, content) {
  const boundary = `photon-${crypto.randomUUID()}`;
  const metadata = { name: FILE_NAME, parents: ["appDataFolder"], mimeType: "application/json" };
  const body = [
    `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", JSON.stringify(metadata),
    `--${boundary}`, "Content-Type: application/json; charset=UTF-8", "", content,
    `--${boundary}--`, ""
  ].join("\r\n");
  return requestJson(token, `${UPLOAD_URL}/files?uploadType=multipart&fields=id`, {
    method: "POST",
    headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
    body
  });
}

export async function updateBackupFile(token, fileId, content) {
  return requestJson(token, `${UPLOAD_URL}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=id`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json; charset=UTF-8" },
    body: content
  });
}

// Drive keeps earlier versions of a file. After a password is set, the ones without it must go.
export async function deleteOldVersions(token, fileId) {
  const url = `${API_URL}/files/${encodeURIComponent(fileId)}/revisions`;
  const list = await requestJson(token, `${url}?pageSize=1000&fields=revisions(id)`);
  for (const revision of (list?.revisions || []).slice(0, -1)) {
    await request(token, `${url}/${encodeURIComponent(revision.id)}`, { method: "DELETE" });
  }
}

export async function deleteBackupFile(token, fileId) {
  try {
    await request(token, `${API_URL}/files/${encodeURIComponent(fileId)}`, { method: "DELETE" });
  } catch (error) {
    if (error.status !== 404) throw error;
  }
}

async function requestJson(token, url, options) {
  const response = await request(token, url, options);
  return response.json();
}

async function request(token, url, options = {}) {
  let response;
  try {
    response = await fetch(url, {
      ...options,
      cache: "no-store",
      credentials: "omit",
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { ...options.headers, Authorization: `Bearer ${token}` }
    });
  } catch {
    throw new DriveError("Could not reach Google Drive. Check your internet connection.");
  }
  if (response.ok) return response;
  throw new DriveError(await errorMessage(response), response.status);
}

async function errorMessage(response) {
  const details = await response.json().catch(() => null);
  const reason = details?.error?.errors?.[0]?.reason || "";
  if (reason === "storageQuotaExceeded") return "Your Google Drive is full. Free up some space to keep syncing.";
  if (reason === "accessNotConfigured") return "The Google Drive API is not turned on for this copy of Photon.";
  if (response.status === 429 || /rateLimit/i.test(reason)) return "Google Drive is busy. Photon will try again later.";
  return `Google Drive returned an error (${response.status}). Photon will try again later.`;
}
