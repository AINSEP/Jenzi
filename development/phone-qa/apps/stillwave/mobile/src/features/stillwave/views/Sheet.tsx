import { BottomSheet, Column, Host, ScrollView } from '@expo/ui';
import { StyleSheet } from 'react-native';
import Library from './Library';
import Notice from './Notice';
import Queue from './Queue';
import SheetHeader from './SheetHeader';
import SleepTimer from './SleepTimer';
import { accent, paper, type Model } from './tokens';

const screens: Record<string, typeof Library> = { sleep: SleepTimer, queue: Queue, library: Library };

// SwiftUI sheet on iOS, Material 3 sheet on Android. It owns the handle, drag, dimming and keyboard.
// Mounted only while open: on Android a full-screen Compose Host takes every tap, despite pointerEvents.
export default function Sheet({ model: m }: { model: Model }) {
  if (!m.sheet) return null;
  const Content = screens[m.shownSheet];
  return <Host colorScheme="light" seedColor={accent} style={StyleSheet.absoluteFill} pointerEvents="none">
    <BottomSheet isPresented onDismiss={m.close} snapPoints={['half', 'full']} containerColor={paper}>
      <Column spacing={12}>
        <SheetHeader model={m} />
        <Notice model={m} />
        <ScrollView>
          <Content model={m} />
        </ScrollView>
      </Column>
    </BottomSheet>
  </Host>;
}
