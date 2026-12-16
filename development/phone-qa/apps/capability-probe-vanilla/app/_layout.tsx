import { NativeTabs } from 'expo-router/native-tabs';

// expo-router native tabs: on iOS 26 the tab bar itself is Liquid Glass.
export default function Layout() {
  return (
    <NativeTabs>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>Probe</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="list.bullet" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="glass">
        <NativeTabs.Trigger.Label>Glass</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf="drop.fill" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
