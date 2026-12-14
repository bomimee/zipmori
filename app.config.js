// S20-B: one Expo config for the development, beta and production builds. app.json stays the shared base
// (scheme, plugins, permission texts). This file adds only what differs per environment.
// None of these values are secrets; the build tool passes them as plain variables.
//
// APP_VARIANT          development (default: npm start, Expo Go, web) | preview (beta, internal builds) | production
// ZIPMORI_APP_ID       base iOS bundle identifier and Android package, e.g. com.example.zipmori. The user decides it,
//                      and it cannot change once a store build is published.
//                      preview (`.beta`) and production refuse to build without it.
//                      development appends `.dev` when it is set, so all three can be installed on one device.
// EAS_PROJECT_ID       the EAS project (UUID). Expo push tokens need it; without it the app shows push as not set up.
// GOOGLE_SERVICES_JSON path to the Android FCM file (an EAS file variable), needed for Android push.
//
// The scheme stays `zipmori` in every variant: invite links are written as zipmori:///invite.

const VARIANTS = {
  development: { name: '집모리 개발', idSuffix: '.dev', needsId: false },
  preview: { name: '집모리 베타', idSuffix: '.beta', needsId: true },
  production: { name: '집모리', idSuffix: '', needsId: true },
};

// An Android package segment must be a Java identifier that is not a keyword; iOS allows no underscore. Lowercase
// letters and digits, starting with a letter, satisfy both.
const JAVA_KEYWORDS = new Set(('abstract assert boolean break byte case catch char class const continue default do double '
  + 'else enum extends false final finally float for goto if implements import instanceof int interface long native new '
  + 'null package private protected public return short static strictfp super switch synchronized this throw throws '
  + 'transient true try void volatile while').split(' '));

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function appId(value) {
  const id = (value ?? '').trim();
  if (!id) return null;
  const segments = id.split('.');
  if (segments.length < 2 || id.length > 150
    || segments.some((segment) => !/^[a-z][a-z0-9]*$/.test(segment) || JAVA_KEYWORDS.has(segment))) {
    throw new Error(`ZIPMORI_APP_ID "${id}" is not a valid app identifier. Use two or more lowercase segments of `
      + 'letters and digits, each starting with a letter and none a Java keyword, such as com.example.zipmori.');
  }
  return id;
}

function easProjectId(config, value) {
  const fromEnv = (value ?? '').trim();
  const fromConfig = config.extra?.eas?.projectId;
  if (fromEnv && !UUID.test(fromEnv)) throw new Error(`EAS_PROJECT_ID "${fromEnv}" is not a UUID.`);
  if (fromEnv && fromConfig && fromEnv !== fromConfig) {
    throw new Error('EAS_PROJECT_ID differs from extra.eas.projectId in app.json. Keep one of them.');
  }
  return fromEnv || fromConfig || null;
}

function resolveAppConfig(config, env = process.env) {
  const variantName = (env.APP_VARIANT ?? '').trim() || 'development';
  const variant = VARIANTS[variantName];
  if (!variant) {
    throw new Error(`APP_VARIANT "${variantName}" is not one of: ${Object.keys(VARIANTS).join(', ')}.`);
  }
  const id = appId(env.ZIPMORI_APP_ID);
  if (variant.needsId && !id) {
    throw new Error(`APP_VARIANT=${variantName} needs ZIPMORI_APP_ID (the iOS bundle identifier and Android package).`);
  }
  const nativeId = id ? id + variant.idSuffix : null;
  const projectId = easProjectId(config, env.EAS_PROJECT_ID);
  const googleServicesFile = (env.GOOGLE_SERVICES_JSON ?? '').trim() || config.android?.googleServicesFile;

  const ios = { ...config.ios, ...(nativeId && { bundleIdentifier: nativeId }) };
  const android = {
    ...config.android,
    ...(nativeId && { package: nativeId }),
    ...(googleServicesFile && { googleServicesFile }),
  };
  return {
    ...config,
    name: variant.name,
    ...(Object.keys(ios).length > 0 && { ios }),
    ...(Object.keys(android).length > 0 && { android }),
    extra: {
      ...config.extra,
      appVariant: variantName,
      ...(projectId && { eas: { ...config.extra?.eas, projectId } }),
    },
  };
}

module.exports = ({ config }) => resolveAppConfig(config);
module.exports.resolveAppConfig = resolveAppConfig;
module.exports.VARIANTS = VARIANTS;
