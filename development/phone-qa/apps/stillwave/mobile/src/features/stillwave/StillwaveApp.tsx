import React from 'react';
import { StatusBar } from 'react-native';
import NowPlaying from './views/NowPlaying';
import Sheet from './views/Sheet';
import { useStillwave } from './hooks';

export default function StillwaveApp() {
  const model = useStillwave();
  return <>
    <StatusBar barStyle="dark-content" />
    <NowPlaying model={model} />
    <Sheet model={model} />
  </>;
}
