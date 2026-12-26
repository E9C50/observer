#!/usr/bin/env node
/**
 * Patches generated Tauri 2 Android / iOS native project files after
 * `tauri android init` or `tauri ios init`:
 *   1. Copies custom mobile app icons (`src-tauri/icons/android` & `src-tauri/icons/ios`)
 *      and removes boilerplate Tauri launcher drawables so both platforms display the
 *      Screeps Observer icon cleanly.
 *   2. Enforces the exact spaced `productName` ("Screeps Observer") in Android
 *      `strings.xml` and iOS `Info.plist` (`CFBundleDisplayName` / `CFBundleName`).
 *   3. Configures cleartext HTTP/WS access for private Screeps servers, keyboard
 *      resize handling, orientations, and Xcode Rust build script PATH.
 *
 * Usage:
 *   node scripts/patch-mobile-config.mjs android
 *   node scripts/patch-mobile-config.mjs ios
 */

import fs from 'node:fs';
import path from 'node:path';

const target = (process.argv[2] || '').toLowerCase();
const root = process.cwd();

function getProductName() {
  const confPath = path.join(root, 'src-tauri/tauri.conf.json');
  try {
    const conf = JSON.parse(fs.readFileSync(confPath, 'utf8'));
    if (typeof conf.productName === 'string' && conf.productName.trim()) {
      return conf.productName.trim();
    }
  } catch {
    /* fallback below */
  }
  return 'Screeps Observer';
}

function escapeXml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function copyDirRecursive(src, dst) {
  fs.mkdirSync(dst, { recursive: true });
  let count = 0;
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      count += copyDirRecursive(s, d);
    } else {
      fs.copyFileSync(s, d);
      count++;
    }
  }
  return count;
}

function findDirNamed(baseDir, dirName) {
  if (!fs.existsSync(baseDir)) return null;
  for (const entry of fs.readdirSync(baseDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const full = path.join(baseDir, entry.name);
    if (entry.name === dirName) return full;
    const nested = findDirNamed(full, dirName);
    if (nested) return nested;
  }
  return null;
}

function setPlistStringKey(plist, key, value) {
  const escaped = escapeXml(value);
  const keyRe = new RegExp(`(<key>${key}<\\/key>\\s*<string>)([\\s\\S]*?)(<\\/string>)`);
  if (keyRe.test(plist)) {
    return plist.replace(keyRe, `$1${escaped}$3`);
  }
  return plist.replace(
    /<\/dict>\s*<\/plist>\s*$/,
    `\t<key>${key}</key>\n\t<string>${escaped}</string>\n</dict>\n</plist>\n`,
  );
}

function patchAndroid() {
  const productName = getProductName();
  const mainDir = path.join(root, 'src-tauri/gen/android/app/src/main');
  const resDir = path.join(mainDir, 'res');
  const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}. Run "npx tauri android init" first.`);
  }

  // 1. Write network_security_config.xml allowing cleartext HTTP/WS for custom private servers.
  const xmlDir = path.join(resDir, 'xml');
  fs.mkdirSync(xmlDir, { recursive: true });
  const netCfgPath = path.join(xmlDir, 'network_security_config.xml');
  fs.writeFileSync(
    netCfgPath,
    `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
    <base-config cleartextTrafficPermitted="true">
        <trust-anchors>
            <certificates src="system" />
        </trust-anchors>
    </base-config>
</network-security-config>
`,
    'utf8',
  );

  // 2. Patch AndroidManifest.xml (cleartext, networkSecurityConfig, roundIcon, adjustResize)
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  if (/android:usesCleartextTraffic="[^"]*"/.test(manifest)) {
    manifest = manifest.replace(/android:usesCleartextTraffic="[^"]*"/g, 'android:usesCleartextTraffic="true"');
  } else {
    manifest = manifest.replace(/<application\b/, '<application android:usesCleartextTraffic="true"');
  }
  if (!manifest.includes('android:networkSecurityConfig')) {
    manifest = manifest.replace(
      /<application\b/,
      '<application android:networkSecurityConfig="@xml/network_security_config"',
    );
  }
  if (!manifest.includes('android:roundIcon')) {
    manifest = manifest.replace(
      /<application\b/,
      '<application android:roundIcon="@mipmap/ic_launcher_round"',
    );
  }
  if (!manifest.includes('android:windowSoftInputMode')) {
    manifest = manifest.replace(
      /<activity\b/,
      '<activity android:windowSoftInputMode="adjustResize"',
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');

  // 3. Patch res/values/strings.xml so the launcher and activity display the spaced productName
  const valuesDir = path.join(resDir, 'values');
  fs.mkdirSync(valuesDir, { recursive: true });
  const stringsPath = path.join(valuesDir, 'strings.xml');
  const escapedName = escapeXml(productName);
  if (fs.existsSync(stringsPath)) {
    let stringsXml = fs.readFileSync(stringsPath, 'utf8');
    let hasAppName = false;
    stringsXml = stringsXml.replace(
      /(<string\s+name="app_name"[^>]*>)[\s\S]*?(<\/string>)/g,
      (_m, pre, post) => {
        hasAppName = true;
        return `${pre}${escapedName}${post}`;
      },
    );
    stringsXml = stringsXml.replace(
      /(<string\s+name="(?:main_activity_title|title_activity_main)"[^>]*>)[\s\S]*?(<\/string>)/g,
      `$1${escapedName}$2`,
    );
    if (!hasAppName) {
      stringsXml = stringsXml.replace(
        /<\/resources>/,
        `    <string name="app_name">${escapedName}</string>\n</resources>`,
      );
    }
    fs.writeFileSync(stringsPath, stringsXml, 'utf8');
  } else {
    fs.writeFileSync(
      stringsPath,
      `<resources>\n    <string name="app_name">${escapedName}</string>\n    <string name="main_activity_title">${escapedName}</string>\n</resources>\n`,
      'utf8',
    );
  }

  // 4. Replace default Tauri boilerplate icons with custom Android adaptive + legacy icons
  const androidIconsSrc = path.join(root, 'src-tauri/icons/android');
  if (fs.existsSync(androidIconsSrc)) {
    // Remove boilerplate default Tauri drawables that conflict with adaptive mipmap icons
    for (const staleRel of [
      'drawable/ic_launcher_background.xml',
      'drawable-v24/ic_launcher_foreground.xml',
    ]) {
      const stalePath = path.join(resDir, staleRel);
      if (fs.existsSync(stalePath)) {
        fs.unlinkSync(stalePath);
      }
    }
    // Avoid duplicate ic_launcher_background color if colors.xml already defines it
    const colorsPath = path.join(valuesDir, 'colors.xml');
    if (fs.existsSync(colorsPath)) {
      const colorsXml = fs.readFileSync(colorsPath, 'utf8');
      const cleaned = colorsXml.replace(/^\s*<color\s+name="ic_launcher_background"[^>]*>[\s\S]*?<\/color>\s*\n?/gm, '');
      if (cleaned !== colorsXml) {
        fs.writeFileSync(colorsPath, cleaned, 'utf8');
      }
    }
    const copied = copyDirRecursive(androidIconsSrc, resDir);
    console.log(`[patch-mobile-config] Installed ${copied} Android icon resource files into ${resDir}`);
  } else {
    console.warn(`[patch-mobile-config] Custom Android icons not found at ${androidIconsSrc}`);
  }

  console.log(`[patch-mobile-config] Patched Android manifest, strings.xml ("${productName}"), & network_security_config.xml`);
}

function patchIos() {
  const productName = getProductName();
  const appleDir = path.join(root, 'src-tauri/gen/apple');
  if (!fs.existsSync(appleDir)) {
    throw new Error(`iOS project not found at ${appleDir}. Run "npx tauri ios init" first.`);
  }

  // Find *_iOS/Info.plist
  const entries = fs.readdirSync(appleDir, { withFileTypes: true });
  const iosFolder = entries.find((e) => e.isDirectory() && e.name.endsWith('_iOS'));
  const plistPath = iosFolder
    ? path.join(appleDir, iosFolder.name, 'Info.plist')
    : path.join(appleDir, 'Info.plist');
  if (!fs.existsSync(plistPath)) {
    throw new Error(`Info.plist not found at ${plistPath}`);
  }

  let plist = fs.readFileSync(plistPath, 'utf8');

  // 1. Enforce spaced display name on iOS Home Screen & sideloaders (never touch CFBundleExecutable)
  plist = setPlistStringKey(plist, 'CFBundleDisplayName', productName);
  plist = setPlistStringKey(plist, 'CFBundleName', productName);

  // 2. Ensure ATS allows HTTP/WS connections to custom private Screeps servers
  if (!plist.includes('NSAppTransportSecurity')) {
    plist = plist.replace(
      /<\/dict>\s*<\/plist>\s*$/,
      `\t<key>NSAppTransportSecurity</key>
\t<dict>
\t\t<key>NSAllowsArbitraryLoads</key>
\t\t<true/>
\t\t<key>NSAllowsLocalNetworking</key>
\t\t<true/>
\t</dict>
</dict>
</plist>
`,
    );
  }

  // 3. Support both portrait and landscape orientations on iPhone
  if (!plist.includes('UISupportedInterfaceOrientations')) {
    plist = plist.replace(
      /<\/dict>\s*<\/plist>\s*$/,
      `\t<key>UISupportedInterfaceOrientations</key>
\t<array>
\t\t<string>UIInterfaceOrientationPortrait</string>
\t\t<string>UIInterfaceOrientationLandscapeLeft</string>
\t\t<string>UIInterfaceOrientationLandscapeRight</string>
\t</array>
</dict>
</plist>
`,
    );
  }

  fs.writeFileSync(plistPath, plist, 'utf8');
  console.log(`[patch-mobile-config] Patched iOS Info.plist ("${productName}") at ${plistPath}`);

  // 4. Replace default Tauri AppIcon PNGs in Assets.xcassets/AppIcon.appiconset
  const iosIconsSrc = path.join(root, 'src-tauri/icons/ios');
  const appIconDir = findDirNamed(appleDir, 'AppIcon.appiconset');
  if (fs.existsSync(iosIconsSrc) && appIconDir) {
    const srcFiles = new Map();
    for (const file of fs.readdirSync(iosIconsSrc)) {
      if (!file.endsWith('.png')) continue;
      const srcPath = path.join(iosIconsSrc, file);
      fs.copyFileSync(srcPath, path.join(appIconDir, file));
      srcFiles.set(file, srcPath);
    }

    // Also inspect Contents.json so any non-standard filename slot gets filled with the matching pixel size
    const contentsPath = path.join(appIconDir, 'Contents.json');
    if (fs.existsSync(contentsPath)) {
      try {
        const sizeToSrc = new Map([
          [20, srcFiles.get('AppIcon-20x20@1x.png')],
          [29, srcFiles.get('AppIcon-29x29@1x.png')],
          [40, srcFiles.get('AppIcon-20x20@2x.png')],
          [58, srcFiles.get('AppIcon-29x29@2x.png')],
          [60, srcFiles.get('AppIcon-20x20@3x.png')],
          [76, srcFiles.get('AppIcon-76x76@1x.png')],
          [80, srcFiles.get('AppIcon-40x40@2x.png')],
          [87, srcFiles.get('AppIcon-29x29@3x.png')],
          [120, srcFiles.get('AppIcon-60x60@2x.png')],
          [152, srcFiles.get('AppIcon-76x76@2x.png')],
          [167, srcFiles.get('AppIcon-83.5x83.5@2x.png')],
          [180, srcFiles.get('AppIcon-60x60@3x.png')],
          [1024, srcFiles.get('AppIcon-512@2x.png')],
        ]);
        const contents = JSON.parse(fs.readFileSync(contentsPath, 'utf8'));
        for (const img of contents.images || []) {
          if (!img.filename || srcFiles.has(img.filename)) continue;
          const mSize = /^([\d.]+)x([\d.]+)$/.exec(String(img.size || ''));
          const mScale = /^(\d+)x$/.exec(String(img.scale || '1x'));
          const px = mSize ? Math.round(parseFloat(mSize[1]) * (mScale ? parseInt(mScale[1], 10) : 1)) : 1024;
          const fallback = sizeToSrc.get(px) || srcFiles.get('AppIcon-512@2x.png');
          if (fallback) {
            fs.copyFileSync(fallback, path.join(appIconDir, img.filename));
            console.log(`[patch-mobile-config] Mapped Contents.json slot ${img.filename} (${px}px)`);
          }
        }
      } catch (err) {
        console.warn('[patch-mobile-config] Failed to inspect Contents.json:', err.message);
      }
    }
    console.log(`[patch-mobile-config] Installed ${srcFiles.size} iOS AppIcon PNGs into ${appIconDir}`);
  } else {
    console.warn(`[patch-mobile-config] Skipped iOS icons (src=${fs.existsSync(iosIconsSrc)}, dst=${appIconDir})`);
  }

  // 5. Patch Xcode project: Build Rust Code PATH + INFOPLIST_KEY_CFBundleDisplayName if present
  const xcodeproj = entries.find((e) => e.isDirectory() && e.name.endsWith('.xcodeproj'));
  if (xcodeproj) {
    const pbxPath = path.join(appleDir, xcodeproj.name, 'project.pbxproj');
    if (fs.existsSync(pbxPath)) {
      let pbx = fs.readFileSync(pbxPath, 'utf8');
      const extraPath = [
        process.env.PATH || '',
        '/opt/homebrew/bin',
        '/usr/local/bin',
        `${process.env.HOME || ''}/.cargo/bin`,
      ]
        .filter(Boolean)
        .join(':')
        .replace(/\\/g, '\\\\')
        .replace(/"/g, '\\"');
      let patched = false;
      pbx = pbx.replace(/shellScript = "((?:\\.|[^"\\])*xcode-script(?:\\.|[^"\\])*)";/g, (_m, body) => {
        if (body.includes('export PATH=')) return _m;
        patched = true;
        return `shellScript = "export PATH=\\"${extraPath}:$PATH\\"\\n${body}";`;
      });
      const escapedPbxName = productName.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const nextPbx = pbx.replace(
        /INFOPLIST_KEY_CFBundleDisplayName\s*=\s*(?:"[^"]*"|[^;]+);/g,
        `INFOPLIST_KEY_CFBundleDisplayName = "${escapedPbxName}";`,
      );
      if (nextPbx !== pbx) {
        pbx = nextPbx;
        patched = true;
      }
      if (patched) {
        fs.writeFileSync(pbxPath, pbx, 'utf8');
        console.log(`[patch-mobile-config] Patched Xcode project ${pbxPath}`);
      } else {
        console.log(`[patch-mobile-config] No Xcode project updates needed in ${pbxPath}`);
      }
    }
  }
}

if (target === 'android') {
  patchAndroid();
} else if (target === 'ios') {
  patchIos();
} else {
  console.error('Usage: node scripts/patch-mobile-config.mjs <android|ios>');
  process.exit(1);
}
