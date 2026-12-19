import { WebView } from 'react-native-webview';
import { Checked } from '../kit';

export default function WebViewScreen() {
  return (
    <Checked run={() => 'WebView rendered inline HTML'}>
      <WebView style={{ height: 200 }} originWhitelist={['*']} source={{ html: '<h1 style="font-size:64px;color:#2f7bff">WebView OK</h1>' }} />
    </Checked>
  );
}
