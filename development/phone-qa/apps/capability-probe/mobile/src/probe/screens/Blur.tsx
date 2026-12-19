import { StyleSheet, Text } from 'react-native';
import { BlurView } from 'expo-blur';
import { Checked } from '../kit';
import { Backdrop } from './Backdrop';

export default function Blur() {
  return (
    <Backdrop>
      <Checked run={() => 'BlurView rendered' } />
      <BlurView intensity={60} tint="light" style={styles.card}><Text style={styles.text}>expo-blur, light, 60</Text></BlurView>
      <BlurView intensity={80} tint="systemChromeMaterialDark" style={styles.card}><Text style={[styles.text, { color: '#fff' }]}>systemChromeMaterialDark</Text></BlurView>
    </Backdrop>
  );
}
const styles = StyleSheet.create({ card: { borderRadius: 24, padding: 28, overflow: 'hidden' }, text: { fontSize: 20, fontWeight: '700' } });
