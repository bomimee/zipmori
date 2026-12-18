// S20-B: app.config.js gives each environment its own name and identifiers on top of app.json. eas.json maps
// build profiles to those environments. The Expo CLI resolves the same native settings that a build would get.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const repo = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, repo), 'utf8');
const { resolveAppConfig, VARIANTS } = require('../app.config.js');
const base = JSON.parse(read('app.json')).expo;
const projectId = '00000000-0000-4000-8000-000000000000';
const resolve = (env) => resolveAppConfig(structuredClone(base), env);

test('each variant has its own name and identifier suffix; scheme, plugins and permission texts stay shared', () => {
  const id = 'com.example.zipmori';
  const dev = resolve({ ZIPMORI_APP_ID: id });
  const beta = resolve({ APP_VARIANT: 'preview', ZIPMORI_APP_ID: id });
  const prod = resolve({ APP_VARIANT: ' production ', ZIPMORI_APP_ID: ` ${id} ` });
  assert.deepEqual([dev, beta, prod].map((config) => config.name), ['집모리 개발', '집모리 베타', '집모리']);
  assert.deepEqual([dev, beta, prod].map((config) => [config.ios.bundleIdentifier, config.android.package]), [
    [`${id}.dev`, `${id}.dev`], [`${id}.beta`, `${id}.beta`], [id, id],
  ]);
  assert.deepEqual([dev, beta, prod].map((config) => config.extra.appVariant), ['development', 'preview', 'production']);
  for (const config of [dev, beta, prod]) {
    assert.equal(config.scheme, 'zipmori', 'invite links are zipmori:///invite in every variant');
    assert.deepEqual(config.plugins, base.plugins);
    assert.equal(config.slug, base.slug);
    assert.equal(config.version, base.version);
  }
  assert.equal(new Set([dev, beta, prod].map((config) => config.ios.bundleIdentifier)).size, 3, 'installable side by side');
});

test('local development needs nothing set and changes nothing native', () => {
  for (const env of [{}, { APP_VARIANT: '' }, { APP_VARIANT: 'development', ZIPMORI_APP_ID: '  ' }]) {
    const config = resolve(env);
    assert.equal(config.name, '집모리 개발');
    assert.equal(config.ios, undefined);
    assert.deepEqual(config.android, base.android, 'only the shared adaptive icon');
    assert.equal(config.extra.eas, undefined, 'no project id: the app shows push as not set up');
  }
});

test('beta and production builds refuse to start without a valid identifier', () => {
  for (const variant of ['preview', 'production']) {
    assert.throws(() => resolve({ APP_VARIANT: variant }), /needs ZIPMORI_APP_ID/);
  }
  assert.throws(() => resolve({ APP_VARIANT: 'staging' }), /not one of: development, preview, production/);
  for (const id of ['zipmori', 'com.Example.zipmori', 'com.example.new', 'com.1example.app', 'com.example-co.app',
    'com..zipmori', 'com.example.zip_mori', '.com.example', `com.${'a'.repeat(150)}`]) {
    assert.throws(() => resolve({ APP_VARIANT: 'production', ZIPMORI_APP_ID: id }), /not a valid app identifier/, id);
  }
  assert.deepEqual(Object.keys(VARIANTS), ['development', 'preview', 'production']);
});

test('the push project id and FCM file come from the build environment, and a conflicting id is refused', () => {
  const withExtra = { ...structuredClone(base), extra: { router: { origin: false } } };
  const config = resolveAppConfig(withExtra, { EAS_PROJECT_ID: projectId, GOOGLE_SERVICES_JSON: '/tmp/google-services.json' });
  assert.deepEqual(config.extra, { router: { origin: false }, appVariant: 'development', eas: { projectId } });
  assert.equal(config.android.googleServicesFile, '/tmp/google-services.json');
  assert.throws(() => resolve({ EAS_PROJECT_ID: 'my-project' }), /not a UUID/);
  const pinned = { ...structuredClone(base), extra: { eas: { projectId } } };
  assert.deepEqual(resolveAppConfig(pinned, {}).extra.eas, { projectId });
  assert.deepEqual(resolveAppConfig(pinned, { EAS_PROJECT_ID: projectId }).extra.eas, { projectId });
  assert.throws(() => resolveAppConfig(pinned, { EAS_PROJECT_ID: '11111111-1111-4111-8111-111111111111' }), /differs/);
});

test('eas.json maps each build profile to its variant and EAS environment and holds no app values', () => {
  const eas = JSON.parse(read('eas.json'));
  const profiles = Object.entries(eas.build);
  assert.deepEqual(profiles.map(([name]) => name).sort(), ['preview', 'production']);
  for (const [name, profile] of profiles) {
    assert.equal(profile.env.APP_VARIANT, name);
    assert.equal(profile.environment, name, 'EXPO_PUBLIC_* values come from the EAS environment of the same name');
    assert.ok(Object.keys(profile.env).every((key) => !key.startsWith('EXPO_PUBLIC_')), `${name} hard-codes an app value`);
    assert.notEqual(profile.developmentClient, true, 'expo-dev-client is not installed');
  }
  assert.equal(eas.build.preview.distribution, 'internal');
  assert.notEqual(eas.build.production.distribution, 'internal');
  assert.doesNotMatch(read('eas.json'), /eyJ[A-Za-z0-9_-]{10,}|sb_secret_|sb_publishable_|service_role|SECRET|TOKEN/i);
});

test('the Expo CLI resolves the production build: identifiers, no Face ID text, SecureStore kept out of Android backup, the splash',
  { timeout: 120_000 }, () => {
    const env = { ...process.env, EXPO_NO_DOTENV: '1', EXPO_NO_TELEMETRY: '1', APP_VARIANT: 'production',
      ZIPMORI_APP_ID: 'com.example.zipmori', EAS_PROJECT_ID: projectId };
    delete env.GOOGLE_SERVICES_JSON;
    const run = spawnSync(process.execPath, [require.resolve('expo/bin/cli'), 'config', '--type', 'introspect', '--json'],
      { cwd: new URL('.', repo), env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 110_000 });
    assert.equal(run.status, 0, run.stderr);
    const config = JSON.parse(run.stdout);
    assert.equal(config.name, '집모리');
    assert.equal(config.ios.bundleIdentifier, 'com.example.zipmori');
    assert.equal(config.android.package, 'com.example.zipmori');
    assert.deepEqual(config.extra.eas, { projectId });
    assert.equal(config.icon, './assets/icon/icon.png');
    assert.deepEqual(config.android.adaptiveIcon, base.android.adaptiveIcon, 'the icon survives the per-build android settings');
    // The splash plugin writes the cream background and the house into both native projects.
    const splash = base.plugins.find((plugin) => Array.isArray(plugin) && plugin[0] === 'expo-splash-screen')[1];
    const colors = config._internal.modResults.android.colors.resources.color;
    assert.equal(colors.find((color) => color.$.name === 'splashscreen_background')?._, splash.backgroundColor);
    assert.match(JSON.stringify(config._internal.modResults.android.styles), /"windowSplashScreenAnimatedIcon"},"_":"@drawable\/splashscreen_logo"/);
    assert.equal(config.ios.infoPlist.UILaunchStoryboardName, 'SplashScreen');
    assert.match(JSON.stringify(config._internal.modResults.ios.splashScreenStoryboard),
      new RegExp(`"name":"SplashScreenLogo","width":${splash.imageWidth},"height":${splash.imageWidth}`));
    const plist = config.ios.infoPlist;
    assert.deepEqual(Object.keys(plist).filter((key) => key.endsWith('UsageDescription')).sort(),
      ['NSCameraUsageDescription', 'NSPhotoLibraryUsageDescription'], 'only photos and camera ask, no Face ID or microphone');
    const manifest = config._internal.modResults.android.manifest.manifest;
    const application = manifest.application[0].$;
    assert.equal(application['android:fullBackupContent'], '@xml/secure_store_backup_rules');
    assert.equal(application['android:dataExtractionRules'], '@xml/secure_store_data_extraction_rules');
    const audio = manifest['uses-permission'].find((permission) => permission.$['android:name'] === 'android.permission.RECORD_AUDIO');
    assert.equal(audio?.$['tools:node'], 'remove', 'the microphone permission is stripped from the merged manifest');
  });
