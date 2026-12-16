import * as Notifications from 'expo-notifications';
import { Checked } from '../kit';

export default function NotificationsScreen() {
  return <Checked run={async () => {
    const permission = await Notifications.getPermissionsAsync();
    const id = await Notifications.scheduleNotificationAsync({ content: { title: 'Probe', body: 'Local notification' }, trigger: null });
    return `permission ${permission.status}; local notification scheduled (${id.slice(0, 8)})`;
  }} />;
}
