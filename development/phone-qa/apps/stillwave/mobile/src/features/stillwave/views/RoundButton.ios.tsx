import { Button, Image } from '@expo/ui/swift-ui';
import { accessibilityLabel, background as fill, buttonStyle, contentShape, disabled as inactive, frame, shapes } from '@expo/ui/swift-ui/modifiers';
import { ink, type RoundButtonProps } from './tokens';

const symbols = {
  library: 'music.note.list', timer: 'timer', heart: 'heart', liked: 'heart.fill', shuffle: 'shuffle',
  previous: 'backward.fill', next: 'forward.fill', repeat: 'repeat', repeatOne: 'repeat.1', queue: 'list.bullet',
  plus: 'plus', close: 'xmark', remove: 'minus.circle', play: 'play.fill', pause: 'pause.fill', more: 'ellipsis',
} as const;

export default function RoundButton({ icon, label, onPress, size = 44, iconSize = 22, color = ink, background = '#00000000', disabled = false }: RoundButtonProps) {
  return <Button onPress={onPress} modifiers={[buttonStyle('plain'), accessibilityLabel(label), inactive(disabled)]}>
    <Image systemName={symbols[icon as keyof typeof symbols]} size={iconSize} color={color}
      modifiers={[frame({ width: size, height: size }), fill(background, shapes.circle()), contentShape(shapes.circle())]} />
  </Button>;
}
