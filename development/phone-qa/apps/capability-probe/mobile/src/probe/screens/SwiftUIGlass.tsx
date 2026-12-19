import { useState } from 'react';
import { Platform, StyleSheet, Text as RNText, View } from 'react-native';
import { BottomSheet, Button, GlassEffectContainer, Group, HStack, Host, Image, Text, VStack } from '@expo/ui/swift-ui';
import { buttonStyle, controlSize, font, glassEffect, padding, presentationDetents, presentationBackgroundInteraction } from '@expo/ui/swift-ui/modifiers';
import { Status, useCheck } from '../kit';
import { Backdrop } from './Backdrop';

export default function SwiftUIGlass() {
  const [sheet, setSheet] = useState(false);
  const result = useCheck(() => {
    if (Platform.OS !== 'ios') throw new Error('@expo/ui/swift-ui renders only on iOS (Android uses @expo/ui/jetpack-compose)');
    return 'SwiftUI Host rendered';
  });
  if (Platform.OS !== 'ios') return <View style={styles.pad}><Status result={result} /></View>;
  return (
    <Backdrop>
      <Status result={result} />
      <Host matchContents style={styles.host}>
        <VStack spacing={16}>
          <Text modifiers={[font({ size: 22, weight: 'bold' }), padding({ all: 18 }), glassEffect({ glass: { variant: 'regular' }, shape: 'roundedRectangle', cornerRadius: 24 })]}>SwiftUI .glassEffect()</Text>
          <Button label="Glass button" modifiers={[buttonStyle('glass'), controlSize('large')]} onPress={() => {}} />
          <Button label="Glass prominent" modifiers={[buttonStyle('glassProminent'), controlSize('large')]} onPress={() => {}} />
          <GlassEffectContainer spacing={20}>
            <HStack spacing={14}>
              <Image systemName="play.fill" size={26} modifiers={[padding({ all: 16 }), glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })]} />
              <Image systemName="heart.fill" size={26} modifiers={[padding({ all: 16 }), glassEffect({ glass: { variant: 'clear', interactive: true }, shape: 'circle' })]} />
              <Image systemName="star.fill" size={26} modifiers={[padding({ all: 16 }), glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' })]} />
            </HStack>
          </GlassEffectContainer>
          <Button label="Show glass sheet" modifiers={[buttonStyle('glass')]} onPress={() => setSheet(true)} />
        </VStack>
        <BottomSheet isPresented={sheet} onIsPresentedChange={setSheet}>
          <Group modifiers={[presentationDetents(['medium']), presentationBackgroundInteraction('enabled')]}>
            <VStack spacing={12} modifiers={[padding({ all: 24 })]}>
              <Text modifiers={[font({ size: 20, weight: 'bold' })]}>Glass sheet</Text>
              <Text>A medium-detent SwiftUI sheet. On iOS 26 its background is Liquid Glass.</Text>
              <Button label="Close sheet" modifiers={[buttonStyle('glassProminent')]} onPress={() => setSheet(false)} />
            </VStack>
          </Group>
        </BottomSheet>
      </Host>
      <RNText style={styles.caption}>@expo/ui/swift-ui inside Expo Go</RNText>
    </Backdrop>
  );
}

const styles = StyleSheet.create({
  pad: { padding: 16 },
  host: { alignSelf: 'center' },
  caption: { textAlign: 'center', color: '#fff', fontWeight: '700' },
});
