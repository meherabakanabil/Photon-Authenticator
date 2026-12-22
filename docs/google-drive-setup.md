# Set up Google Drive backup

Google only lets an app sign people in if the app is registered with Google. You do this once, for free. Google changes the names of its menus now and then, so a label may differ slightly.

## 1. Find your extension ID

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Click **Reload** on Photon Authenticator. If Chrome turns it off and asks about the new permission, accept it.
3. Copy the **ID**, a line of 32 letters.

Your redirect address is `https://YOUR-ID.chromiumapp.org/`, with the ID in place of `YOUR-ID` and the `/` at the end.

## 2. Create the Google project

1. Open <https://console.cloud.google.com> and create a project, for example "Photon Authenticator".
2. Go to **APIs & Services > Library**, search for **Google Drive API** and click **Enable**.

## 3. Set up the sign-in screen

1. Open **Google Auth Platform** (also called **OAuth consent screen**) and click **Get started**.
2. Enter the app name and your email address, and choose **External** as the audience.
3. Under **Data Access**, add this permission: `https://www.googleapis.com/auth/drive.appdata`
4. Under **Audience**, either add your own address as a **test user**, or click **Publish app** so that anyone can sign in. In test mode Google asks you to sign in again every 7 days.

Google classes this permission as non-sensitive. Photon can only see its own hidden folder, not your other files.

## 4. Create the client ID

1. Under **Clients**, click **Create client** and choose **Web application**.
2. Under **Authorized redirect URIs**, add the redirect address from step 1. Leave the JavaScript origins empty.
3. Click **Create** and copy the **client ID**. It ends in `.apps.googleusercontent.com`. Photon does not use the client secret, so do not put it in the code.

## 5. Add it to Photon

1. Open `src/shared/google-config.js` and paste the client ID between the quotes:

   ```js
   export const GOOGLE_CLIENT_ID = "YOUR-CLIENT-ID.apps.googleusercontent.com";
   ```

2. Reload Photon in `chrome://extensions`.
3. Open **Settings > Google Drive backup** and turn on the switch.

## Using another computer

An extension loaded from a folder gets its ID from that folder's path, so it can be different on each computer. Add one redirect address for each ID to the same client. An extension installed from the Chrome Web Store has the same ID everywhere.

## Other browsers

- **Edge, Brave and Opera** work like Chrome. Find the ID on their own extensions page and add its redirect address.
- **Firefox** has one address for everyone, because its ID is in the manifest: `http://127.0.0.1/mozoauth2/b3f72a0c1ca6020c5d93e1ec7a63b43713e9fd32`. It has no `/` at the end. It changes if you change the `id` in `browsers/firefox/manifest.json`.
- **Safari** does not let extensions sign in to Google, so Drive backup is off there.

## If something goes wrong

- **Error 400: redirect_uri_mismatch**: the redirect address in step 4 does not match the extension ID. Check the ID and the `/` at the end.
- **Access blocked** or **Error 403: access_denied**: the app is in test mode and this Google account is not a test user.
- **The Google Drive API is not turned on**: repeat step 2 and wait a few minutes.
