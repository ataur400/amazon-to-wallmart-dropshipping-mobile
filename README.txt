SW PRODUCT FINDER — DESKTOP APP (v7.12.0)
Sam's Club -> Walmart product finder. Created by Engr Ataur Rahman · WhatsApp +88 01741 282813
=====================================================================================

WHAT THIS IS
The same finder as the Chrome extension v7, as its own Windows (or Mac) app:
- its own window, taskbar icon, Start-menu and desktop shortcut;
- Sam's Club and Walmart run INSIDE the app window — no separate browser ever opens (sign-in remembered);
- product links open in an in-app panel ("↗ My browser" button if you want your normal browser);
- results, history and settings saved in your user folder (Help -> Open data folder);
- the computer is kept awake while a scan runs.

ONE-TIME SETUP (Windows)
1. Install Node.js "LTS" from https://nodejs.org (Next, Next, Finish).
2. Unzip this folder somewhere permanent, e.g. Documents\SW-Product-Finder.
3. Double-click BUILD-WINDOWS.bat. It downloads the build tools (a few minutes the first time)
   and creates the app in the "dist" folder:
     - "SW Product Finder Setup 7.12.0.exe"  -> installer (desktop + Start-menu shortcuts)
     - "SW-Product-Finder-7.12.0-portable.exe" -> runs without installing
4. Windows may say "Windows protected your PC" because the app is not code-signed.
   Click "More info" -> "Run anyway". (A code-signing certificate removes this message.)

Just want to try it first? Double-click RUN-APP.bat (also needs Node.js) — it starts the app
without building an installer.

FIRST RUN
1. Tools tab -> "Built-in browsers — sign in once": open Sam's Club and Walmart and sign in.
2. Tools -> "Run system check".
3. Scan tab -> choose a Quick start preset -> Start scan.

HUMAN CHECKS ("Robot or human?")
Hands-free (default): the check page is closed after 5 seconds and a fresh one opens 10 seconds
later, continuing with the same product (3 quick tries). If Walmart still asks, the check is shown
in a panel inside the app — press & hold it once and the scan continues by itself.
"Show it to me": the check is shown in the in-app panel right away.
The app never solves or bypasses these checks.

MAC
Run "npm install" then "npm run build-mac" in this folder (Terminal).

UPDATING THE APP FILES
The finder itself lives in the "app" folder (same files as the Chrome extension).
