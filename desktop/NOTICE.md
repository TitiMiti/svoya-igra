# Included software and source

Svoya Igra is based on Surge-Tech/jeopardy (MIT); the complete MIT notice is included.
Tiny5 is copyright The Tiny5 Project Authors and uses SIL OFL 1.1; its unchanged license accompanies the font.
React, Socket.IO, Express, Leaflet and other JavaScript dependency notices are collected in THIRD_PARTY_NOTICES.txt.
Leaflet is BSD-2-Clause; map tiles are provided by OpenStreetMap contributors under their attribution/tile usage policies. Tiles are not bundled or downloaded for offline use. Maps, YouTube, and remote media need internet access.

Electron's MIT notice and Chromium's full third-party license document are included. Electron bundles its own Chromium and Node.js; no system Node.js, Python, Docker or package manager is installed, changed or removed by this app.

FFprobe is a separate, unmodified FFmpeg executable built by this project from the exact source archive identified in ffmpeg-source.json. GPL/nonfree/version3 code, external-library autodetection and network protocols are disabled. The resulting build reports LGPL version 2.1 or later. COPYING.LGPLv2.1, the exact configure/build script, build log/configuration, binary checksum and provenance are included in this directory. The corresponding source archive is distributed as a separate asset with the same application release, alongside the full application source. You may rebuild or replace this separate executable with a compatible modified ffprobe; the application invokes the file in resources/bin and does not link FFmpeg into Electron. No extra restrictions are imposed on modification, replacement or reverse engineering of that component for debugging such changes.

No copyrighted game artwork, melodies, recordings or music are included. The demo uses original images and a nonmelodic sound effect.