<p align="center">
  <a href="https://photonstack.dev/authenticator/"><img src=".github/images/website-preview.png" alt="Photon Authenticator. Free, open source and true encrypted 2 Factor Authenticator. No servers, no tracking, works offline." width="840"></a>
</p>

<h1 align="center">Photon Authenticator</h1>

<p align="center">
  An open source, secure, local first 2 factor authenticator extension for your browser.
</p>

<p align="center">
  <a href="https://github.com/photonstackdev/Photon-Authenticator/releases/latest"><img src="https://img.shields.io/github/v/release/photonstackdev/Photon-Authenticator?label=version&color=17a673" alt="Latest version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-17a673" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/browsers-Chrome%20%7C%20Edge%20%7C%20Brave%20%7C%20Opera-17a673" alt="Works in Chrome, Edge, Brave and Opera">
</p>

<p align="center">
  <a href="https://photonstack.dev/authenticator/">Website</a> ·
  <a href="https://photonstack.dev/authenticator/download/">Download</a> ·
  <a href="https://photonstack.dev/authenticator/how-it-works/">How it works</a> ·
  <a href="https://photonstack.dev/authenticator/security/">Security</a> ·
  <a href="https://photonstack.dev/authenticator/support/">Support</a>
</p>

## Features

<p align="center">
  <img src=".github/images/autofill.png" alt="One click, and the code autofills: the 6-digit code of an account appears in the boxes of a sign-in page" width="410">
  <img src=".github/images/import.png" alt="Move in with the accounts you have: from a backup file, QR images or otpauth links" width="410">
  <img src=".github/images/private-codes.png" alt="See one code ahead, or hide them all: one account shows the next code, another shows dots instead of digits" width="410">
  <img src=".github/images/drive-backup.png" alt="Encrypted before it leaves your device: accounts are locked with your password, then saved in your Google Drive" width="410">
</p>

- **Copy or autofill:** click an account to copy its code, or press Autofill and the code goes into the box on the sign-in page.
- **Easy import:** QR images, `otpauth` links and backup files. The export QR codes of Google Authenticator work too.
- **PIN and passkey lock:** with a PIN set, your accounts stay encrypted until you unlock them. Auto-lock does it for you.
- **Encrypted backup:** save all your accounts in one file, encrypted with your own password.
- **Google Drive backup:** optional, and encrypted on your device before it is uploaded.
- **Groups, search and order:** keep Work and Personal apart, and sort accounts the way you like.
- **Your look:** light, dark and AMOLED black themes, compact width, and your own logo for every account.
- **Private codes:** show dots instead of digits on a shared screen, or show the next code early.
- **Trash:** deleted accounts can be restored for 30 days.

There are no ads, no analytics and no sign-up. Codes are made on your device, so they also work without the internet.

## Install

Photon Authenticator is not in the browser stores yet, so you add it by hand. It takes about a minute.

1. Download the zip for your browser: [Chrome](https://github.com/photonstackdev/Photon-Authenticator/releases/download/v1.0.0/photon-authenticator-1.0.0-chrome.zip), [Edge](https://github.com/photonstackdev/Photon-Authenticator/releases/download/v1.0.0/photon-authenticator-1.0.0-edge.zip), [Brave](https://github.com/photonstackdev/Photon-Authenticator/releases/download/v1.0.0/photon-authenticator-1.0.0-brave.zip) or [Opera](https://github.com/photonstackdev/Photon-Authenticator/releases/download/v1.0.0/photon-authenticator-1.0.0-opera.zip).
2. Unzip it into a folder that you will keep. Photon Authenticator runs from that folder.
3. Open the extensions page: `chrome://extensions`, `edge://extensions`, `brave://extensions` or `opera://extensions`.
4. Turn on **Developer mode**.
5. Click **Load unpacked** and choose the unzipped folder.

Chrome and Edge need version 120 or newer.

> [!IMPORTANT]
> **To update**, save an encrypted backup first (Settings, then Export). Then replace the files in the same folder and click reload on the extensions page. Do not remove the extension or move its folder, because that also removes your accounts.

## Security

<p align="center">
  <img src=".github/images/lock.png" alt="Locked means encrypted: the lock page asks for the PIN, with encrypted text behind it" width="620">
</p>

| What | How |
| --- | --- |
| Your accounts | Stored in your browser, encrypted with AES-256-GCM |
| PIN | 6 to 12 digits. It protects the key to your accounts, using PBKDF2 with 1,000,000 rounds |
| Wrong PINs | After five wrong PINs you have to wait 30 seconds. The wait doubles each time, up to one hour |
| While locked | The unlocked key is only kept in memory, and locking removes it. No codes can be made |
| Backups | Encrypted with your password, using PBKDF2 with 600,000 rounds and AES-256-GCM |

**Set a PIN.** Without one, the key stays in your browser profile, and anyone who can use your browser can open Photon Authenticator. Nobody can reset a forgotten PIN, so keep an encrypted backup and the recovery codes of your websites.

Read more about [how it works](https://photonstack.dev/authenticator/how-it-works/), what the extension [can and cannot protect](https://photonstack.dev/authenticator/security/), and the [privacy policy](https://photonstack.dev/authenticator/privacy/).

### Permissions

| Permission | Why |
| --- | --- |
| `storage` | Keeps your encrypted accounts and settings in the browser |
| `activeTab`, `scripting` | Autofill and scanning QR codes, only on the page you are on and only when you ask for it |
| `alarms` | Auto-lock and regular syncing |
| `identity`, `www.googleapis.com` | Google Drive backup, only if you turn it on |

## Development

It is plain HTML, CSS and JavaScript, without a build step. Load the project folder with **Load unpacked** to run it.

The tests need Node.js 20 or newer:

```sh
npm test
```

| Folder | What is inside |
| --- | --- |
| `src/popup` | The pages of the extension |
| `src/background` | The service worker: auto-lock, scanning and syncing |
| `src/content` | Scripts that run on a page when you scan or autofill |
| `src/shared` | Codes, encryption, storage and import |
| `tests` | Tests |

## Help

- **Something does not work?** Look at the [support page](https://photonstack.dev/authenticator/support/) or [report an issue](https://github.com/photonstackdev/Photon-Authenticator/issues/new). Please never post setup keys, codes or backup files.
- **Found a security problem?** Tell the [developer](https://meherabhossain.com/contact) privately instead of opening an issue.

## License

[MIT](LICENSE). Made by [Meherab Hossain](https://meherabhossain.com/).
