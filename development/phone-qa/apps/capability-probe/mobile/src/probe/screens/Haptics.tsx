import * as Haptics from 'expo-haptics';
import { Checked } from '../kit';

export default function HapticsScreen() {
  return <Checked run={async () => { await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium); await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success); return 'impact + notification haptics sent'; }} />;
}
