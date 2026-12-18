'use strict';
/**
 * Auto-update for packaged builds (electron-updater).
 * It stays switched off until a release location is configured: electron-builder only ships
 * `app-update.yml` when package.json has a `build.publish` entry, and macOS updates also need
 * a signed and notarised app. See "Releasing" in the README.
 */
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

function init() {
  if (!app.isPackaged) return;
  if (!fs.existsSync(path.join(process.resourcesPath, 'app-update.yml'))) return;
  let autoUpdater;
  try {
    ({ autoUpdater } = require('electron-updater'));
  } catch {
    return;
  }
  autoUpdater.on('error', e => console.error('Update check failed:', e.message));
  // Downloads in the background, shows a system notification, and installs when the app quits.
  autoUpdater.checkForUpdatesAndNotify().catch(() => {});
}

module.exports = { init };
