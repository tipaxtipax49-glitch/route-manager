# Route Manager

Android starter project. This first milestone provides the Android WebView shell, an OpenStreetMap view, and GPS location permission handling.

## Build APK
GitHub Actions runs the workflow **Build Android APK** on pushes to `main` and manually via Actions > Build Android APK > Run workflow. Download the `route-manager-debug-apk` artifact after a successful run.

## Current milestone
- Android app shell
- Leaflet map using OpenStreetMap tiles
- Current GPS location

## Not implemented yet
Authentication and roles, Google Sheets/backend sync, destination import, driver assignment, optimized multi-stop routing, delivery status and collected amount, and external navigation intents. This is a starter build, not a production-ready delivery system.

Public map/routing endpoints may impose usage limits and are not guaranteed for production workloads.
