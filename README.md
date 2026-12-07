<!-- coderabbit-ai-generated:v1 -->

# Pocket Bridge

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:200f90c4d85327f1a3a42bd9c7aa24e2441117ff9962433c3119e138c5e84cfa -->

An Android and browser companion for a Vivo Y19s that offers Claude a small set of MCP tools.

<!-- /coderabbit-ai-generated:v1 --> <!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:93bc25cf66d55a4273dfc688f0100ea1bc3d2cb9165e34257e395ade7893cbc6 -->

It shares connection status and asks for phone approval before sharing location or clipboard text. The Android app can also open installed launcher apps after approval. It does not operate apps, calls, messages, files, or the screen.

<!-- /coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:385f7b006fea3abf142fa9fbb4bedbbaf56ebc5ccbbc1881cb54a31fd76210f9 -->

## Android app

Build the Android test APK with `./android/build-apk.sh` using JDK 21, Android SDK platform 35 and build-tools 35.0.0. The build creates a local test signing key under `$HOME/runtime/android/`; keep it to install updates over this build. This is a test build, not a Play Store release.

Install the APK on an Android 8.0 or newer phone. When opening it, enter the public HTTPS origin of the Pocket Bridge server. Copy the MCP URL into Claude's custom connector setup, then copy the connection key when Claude asks. Keep the app open to approve location and clipboard requests. Android may ask you to permit installing apps from the source used to download it.

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:b88469a889ef106cfa57256d88ae1639f19c8a8d5b8c5abe6e433fbe4ae955ea -->

The Android app offers status, location, clipboard and app opening. Ask Claude to open an installed app by its exact name; approve and choose the app on the phone. Opening an app does not give Claude access to its contents or controls. The server and app must both be updated for this feature, and the app must remain open to receive requests. Both the phone and Claude require a reachable, deployed server; the APK does not deploy one.

<!-- /coderabbit-ai-generated:v1 -->

## Run locally

<!-- /coderabbit-ai-generated:v1 -->

Requires Node.js 20 or newer.

```sh
npm start
```

Open `http://localhost:3000`. Run `npm test` for the connection and approval flow.

## Connect Claude

<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:2c2b62149b361f2ec1af25a0e02657103e7a499fb73c38947e99e47fc1b41b41 -->

1. Deploy this Node server as a **single instance** behind a publicly reachable HTTPS origin. On Render, `render.yaml` defines a free web service and the server uses Render’s `RENDER_EXTERNAL_URL` automatically. Elsewhere, set `PUBLIC_BASE_URL` to the public origin (for example `https://pocket.example.com`) and set `PORT` as required by the host. The local preview is not a public Claude connector. Render’s free instance may sleep and lose its in-memory pairings; reconnect Claude after a restart.

<!-- /coderabbit-ai-generated:v1 -->
2. Open the deployed site in Chrome on the phone. Keep it open and copy the private connection key from the page. Browser location and clipboard APIs require HTTPS and may require additional browser permission.
3. In Claude, add a custom connector using the site's `/mcp` URL. When prompted, enter the phone's key to authorize the connection.
4. Ask Claude to check the phone status, request location, or request clipboard text. Approve or decline each private request on the phone within one minute.

The key grants access to the companion; keep it private. Disconnect & reset revokes the current connections. Requests only work while the page is open and polling. Android can suspend browser tabs in the background.

This is an experimental, in-memory single-instance implementation: restarting the server clears pairings, OAuth registrations and tokens, and pending requests. Reconnect Claude after a restart. This implementation has not been verified against a live Claude account or a physical Vivo phone. It needs durable storage, operational rate limiting and a security review before broader public deployment.
