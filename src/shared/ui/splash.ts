import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';

// The native splash (app.json, expo-splash-screen) stays up until the app can draw its first screen. Without this,
// expo-router hides it as soon as its root mounts, while the root layout still waits for the heading font: a blank
// cream screen would flash between the splash and the app. The web has no native splash; both calls do nothing there.

/** Call once at module scope in the root layout, before the router hides the splash itself. */
export function holdSplash() {
  SplashScreen.preventAutoHideAsync().catch(() => undefined);
}

/** Hides the splash once `ready` turns true. A splash left up would hide the app, so failures are ignored. */
export function useReleaseSplash(ready: boolean) {
  useEffect(() => {
    if (ready) SplashScreen.hideAsync().catch(() => undefined);
  }, [ready]);
}
