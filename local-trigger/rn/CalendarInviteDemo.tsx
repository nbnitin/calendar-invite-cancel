// Local trigger: how a React Native (Expo) app would use the server-side .ics approach.
// Drop into any Expo screen. No expo-calendar, no AsyncStorage, nothing stored on device:
// the app only hands the .ics URL to the OS with Linking.openURL(url).
// Identity (UID) lives on the server.
import React from 'react';
import { Alert, Button, Linking, Platform, ScrollView, Text } from 'react-native';

// iOS Simulator shares the Mac's localhost; Android Emulator reaches the host at 10.0.2.2.
// For a real device use the Mac's LAN IP (printed by `node server.js`).
const BASE = Platform.OS === 'android' ? 'http://10.0.2.2:8787' : 'http://localhost:8787';

type AddMethod = 'publish' | 'request';
type CancelVariant = 'cancel' | 'publish';

export const addUrl = (type: 'single' | 'series', method: AddMethod = 'publish') =>
  `${BASE}/ics/add?type=${type}&method=${method}`;
export const cancelUrl = (
  type: 'single' | 'series' | 'occurrence',
  variant: CancelVariant = 'cancel',
  date?: string, // YYYYMMDD, only for type=occurrence
) => `${BASE}/ics/cancel?type=${type}&variant=${variant}${date ? `&date=${date}` : ''}`;

async function open(url: string) {
  try {
    // On iOS this opens Safari, which
    // shows the iCalendar preview sheet; on Android it goes to the browser / ACTION_VIEW.
    await Linking.openURL(url);
  } catch (e) {
    Alert.alert('Could not open calendar link', String(e));
  }
}

// In the real flow, the "cancel" link would be opened right after the cancel API succeeds
// (e.g. after the user cancels a booking), or better, emailed by the server as an iMIP CANCEL
// (see ../email-trigger).
export default function CalendarInviteDemo() {
  return (
    <ScrollView contentContainerStyle={{ padding: 16, gap: 8 }}>
      <Text style={{ fontWeight: '600' }}>Local trigger .ics add/cancel demo ({BASE})</Text>
      <Button title="Add single class" onPress={() => open(addUrl('single'))} />
      <Button title="Add series" onPress={() => open(addUrl('series'))} />
      <Button title="Cancel single (METHOD:CANCEL)" onPress={() => open(cancelUrl('single'))} />
      <Button title="Cancel single (PUBLISH + STATUS:CANCELLED)" onPress={() => open(cancelUrl('single', 'publish'))} />
      <Button title="Cancel whole series" onPress={() => open(cancelUrl('series'))} />
      <Button title="Open demo page (pick occurrence there)" onPress={() => open(`${BASE}/`)} />
    </ScrollView>
  );
}
