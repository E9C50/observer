#!/usr/bin/env node
/**
 * Patches generated Tauri 2 Android / iOS native project files after
 * `tauri android init` or `tauri ios init` so private Screeps servers
 * (HTTP / WS over LAN or custom ports) and mobile keyboard/orientation
 * handling work cleanly out of the box.
 *
 * Usage:
 *   node scripts/patch-mobile-config.mjs android
 *   node scripts/patch-mobile-config.mjs ios
 */

import fs from 'node:fs';
import path from 'node:path';

const target = (process.argv[2] || '').toLowerCase();
const root = process.cwd();

function patchAndroid() {
  const mainDir = path.join(root, 'src-tauri/gen/android/app/src/main');
  const manifestPath = path.join(mainDir, 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}. Run "npx tauri android init" first.`);
  }

  // 1. Write network_security_config.xml allowing cleartext HTTP/WS for custom private servers.
  const xmlDir = path.join(mainDir, 'res/xml');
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

  // 2. Patch AndroidManifest.xml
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
  if (!manifest.includes('android:windowSoftInputMode')) {
    manifest = manifest.replace(
      /<activity\b/,
      '<activity android:windowSoftInputMode="adjustResize"',
    );
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');
  console.log('[patch-mobile-config] Patched Android manifest & network_security_config.xml');
}

function patchIos() {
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

  // Ensure ATS allows HTTP/WS connections to custom private Screeps servers
  if (!plist.includes('NSAppTransportSecurity')) {
    plist = plist.replace(
      /<\/dict>\s*<\/plist>\s*$/,
      `	<key>NSAppTransportSecurity</key>
	<dict>
		<key>NSAllowsArbitraryLoads</key>
		<true/>
		<key>NSAllowsLocalNetworking</key>
		<true/>
	</dict>
</dict>
</plist>
`,
    );
  }

  // Support both portrait and landscape orientations on iPhone
  if (!plist.includes('UISupportedInterfaceOrientations')) {
    plist = plist.replace(
      /<\/dict>\s*<\/plist>\s*$/,
      `	<key>UISupportedInterfaceOrientations</key>
	<array>
		<string>UIInterfaceOrientationPortrait</string>
		<string>UIInterfaceOrientationLandscapeLeft</string>
		<string>UIInterfaceOrientationLandscapeRight</string>
	</array>
</dict>
</plist>
`,
    );
  }

  fs.writeFileSync(plistPath, plist, 'utf8');
  console.log(`[patch-mobile-config] Patched iOS Info.plist at ${plistPath}`);

  // Patch Xcode project Build Rust Code script phase so xcodebuild inherits runner PATH (node/npm/cargo)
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
      if (process.env.CI && !process.env.APPLE_DEVELOPMENT_TEAM) {
        const nextPbx = pbx.replace(/CODE_SIGN_STYLE = Automatic;/g, 'CODE_SIGN_STYLE = Manual;');
        if (nextPbx !== pbx) {
          pbx = nextPbx;
          patched = true;
        }
      }
      if (patched) {
        fs.writeFileSync(pbxPath, pbx, 'utf8');
        console.log(`[patch-mobile-config] Patched Xcode project ${pbxPath}`);
      } else {
        console.log(`[patch-mobile-config] No xcode-script phase matched in ${pbxPath}`);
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
