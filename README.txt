SW PRODUCT FINDER — DESKTOP APP (v7.2.0)
Sam's Club -> Walmart product finder. Created by Engr Ataur Rahman · WhatsApp +88 01741 282813
=====================================================================================

WHAT THIS IS
The same finder as the Chrome extension v7, as its own Windows (or Mac) app:
- its own window, taskbar icon, Start-menu and desktop shortcut;
- its own built-in Sam's Club and Walmart browsers (your sign-in is remembered);
- results, history and settings saved in your user folder (Help -> Open data folder);
- the computer is kept awake while a scan runs.

ONE-TIME SETUP (Windows)
1. Install Node.js "LTS" from https://nodejs.org (Next, Next, Finish).
2. Unzip this folder somewhere permanent, e.g. Documents\SW-Product-Finder.
3. Double-click BUILD-WINDOWS.bat. It downloads the build tools (a few minutes the first time)
   and creates the app in the "dist" folder:
     - "SW Product Finder Setup 7.2.0.exe"  -> installer (desktop + Start-menu shortcuts)
     - "SW-Product-Finder-7.2.0-portable.exe" -> runs without installing
4. Windows may say "Windows protected your PC" because the app is not code-signed.
   Click "More info" -> "Run anyway". (A code-signing certificate removes this message.)

Just want to try it first? Double-click RUN-APP.bat (also needs Node.js) — it starts the app
without building an installer.

FIRST RUN
1. Tools tab -> "Built-in browsers — sign in once": open Sam's Club and Walmart and sign in.
2. Tools -> "Run system check".
3. Scan tab -> choose a Quick start preset -> Start scan.

HUMAN CHECKS ("Robot or human?")
The built-in browsers work hidden during a scan. When a site shows a human check, that browser
window pops up in front of you (with a desktop notification and a flashing taskbar icon).
Complete the check there; the window hides again and the scan continues by itself. The app
never solves these checks automatically. If nobody completes it, the cool-down settings apply.
"Browsers" button in the header shows the hidden browsers at any time.

MAC
Run "npm install" then "npm run build-mac" in this folder (Terminal).

UPDATING THE APP FILES
The finder itself lives in the "app" folder (same files as the Chrome extension).
