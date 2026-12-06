import React, { useEffect, useState } from 'react';
import { AppState, Platform, View, useColorScheme } from 'react-native';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import {
  Geist_400Regular,
  Geist_500Medium,
  Geist_600SemiBold,
  Geist_700Bold,
} from '@expo-google-fonts/geist';
import {
  GeistMono_400Regular,
  GeistMono_500Medium,
  GeistMono_600SemiBold,
  GeistMono_700Bold,
} from '@expo-google-fonts/geist-mono';
import { checkpoint, initDatabase } from '@/db/client';
import { seedAll } from '@/db/seed';
import { useSettings } from '@/store/settings';
import { useRevision } from '@/lib/db-hooks';
import {
  subscribeForegroundEvents,
  syncWorkoutNotification,
} from '@/features/workout/workout-notification';
import { ThemeProvider, useTheme } from '@/ui/theme';
import { palette } from '@/ui/tokens';
import { hideNavigationBar } from '@/ui/system-bars';
import { ModalHost, useModals } from '@/ui/SystemModal';
import { useSyncEngine } from '@/features/sync/engine';

// Hold the native splash — the mountain-range mark on the theme's ground —
// until the database has migrated and Geist has loaded, so the first painted
// frame is the finished UI rather than a flash of unstyled text.
void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const [ready, setReady] = useState(false);
  const loadSettings = useSettings((s) => s.load);

  // The splash follows the OS appearance, so the backstop below does too.
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';

  const [fontsReady] = useFonts({
    Geist_400Regular,
    Geist_500Medium,
    Geist_600SemiBold,
    Geist_700Bold,
    GeistMono_400Regular,
    GeistMono_500Medium,
    GeistMono_600SemiBold,
    GeistMono_700Bold,
  });

  useEffect(() => {
    // Synchronous and sub-millisecond, so there is no loading screen to design.
    initDatabase();
    seedAll();
    loadSettings();
    setReady(true);
  }, [loadSettings]);

  // WAL housekeeping so the sidecar file does not creep over months of use
  // (IMPLEMENTATION_PLAN.md section 6).
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') checkpoint();
    });
    return () => sub.remove();
  }, []);

  const booted = ready && fontsReady;

  useEffect(() => {
    if (booted) void SplashScreen.hideAsync();
  }, [booted]);

  // The native splash is still on screen at this point, so this view is only
  // ever a colour-matched backstop during the handover.
  if (!booted) return <View style={{ flex: 1, backgroundColor: palette[scheme].bgBase }} />;

  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: palette[scheme].bgBase }}>
      <SafeAreaProvider>
        <ThemeProvider fontsReady={fontsReady}>
          <Chrome />
        </ThemeProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

/**
 * Hides Android's navigation bar (the gesture pill or the 3-button bar) while
 * Forte is open, for an edge-to-edge screen at the bench. A swipe up from the
 * bottom edge shows it temporarily over the app ('overlay-swipe'), so system
 * back/home stay one gesture away and the layout never jumps.
 *
 * app.json sets the same state at launch so there is no flash of the bar;
 * this re-applies it on every return to the foreground, because some OEM
 * skins (MIUI/HyperOS among them) restore the bar after a trip to another app.
 *
 * Sheets are drawn inside the app's window (SystemModal), so they no longer
 * need the bar shown.
 */
function useImmersiveNavigationBar() {
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    hideNavigationBar();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') hideNavigationBar();
    });
    return () => sub.remove();
  }, []);
}

/**
 * Keeps the lock-screen workout notification in step with the database.
 * Mounted at the root rather than in Active Workout so it keeps working after
 * the workout is minimised. Every write bumps the revision, so one effect
 * covers logging, rest, skipping, finishing and discarding alike.
 */
function useWorkoutNotification() {
  const rev = useRevision((s) => s.rev);
  const enabled = useSettings((s) => s.lockScreenControls);
  const unit = useSettings((s) => s.unit);

  useEffect(() => {
    void syncWorkoutNotification();
  }, [rev, enabled, unit]);

  useEffect(() => subscribeForegroundEvents(), []);
}

function Chrome() {
  const { c, name, reducedMotion } = useTheme();
  // Reduced motion keeps transitions but makes them opacity-only (DESIGN.md 3.5).
  const slide = (motion: 'slide_from_bottom' | 'slide_from_right') =>
    reducedMotion ? ('fade' as const) : motion;
  useImmersiveNavigationBar();
  useWorkoutNotification();
  useSyncEngine();
  // While a sheet is open, the screen under it is hidden from screen readers,
  // as a separate dialog window used to do.
  const sheetOpen = useModals((s) => s.entries.some((e) => !e.closing));
  return (
    <>
      <StatusBar style={name === 'dark' ? 'light' : 'dark'} />
      <View
        style={{ flex: 1 }}
        importantForAccessibility={sheetOpen ? 'no-hide-descendants' : 'auto'}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: c.bgBase },
            animation: 'fade',
          }}
        >
          <Stack.Screen name="(tabs)" />
          {/*
            Active Workout sits ABOVE the tab stack as a full-screen modal route.
            This is the single most important navigational decision in the app:
            there is no tab bar to wander into mid-set (DESIGN.md 4).
          */}
          <Stack.Screen
            name="workout/active"
            options={{ animation: slide('slide_from_bottom'), gestureEnabled: false }}
          />
          <Stack.Screen name="workout/summary" options={{ gestureEnabled: false }} />
          <Stack.Screen name="day/[day]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="workouts/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="session/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="lift/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="settings" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="body/[kind]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="body/measurements" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="body/about" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="labs/index" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="labs/new" options={{ animation: slide('slide_from_bottom') }} />
          <Stack.Screen name="labs/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="labs/marker/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="labs/read/[id]" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="claude/brief" options={{ animation: slide('slide_from_right') }} />
          <Stack.Screen name="pair" options={{ animation: slide('slide_from_right') }} />
        </Stack>
      </View>
      <ModalHost />
    </>
  );
}
