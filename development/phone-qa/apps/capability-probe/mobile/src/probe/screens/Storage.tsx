import * as SQLite from 'expo-sqlite';
import * as SecureStore from 'expo-secure-store';
import { File, Paths } from 'expo-file-system';
import { Checked } from '../kit';

export default function Storage() {
  return <Checked run={async () => {
    const db = await SQLite.openDatabaseAsync(':memory:');
    await db.execAsync('create table t (v text); insert into t values (\'sqlite ok\');');
    const row = await db.getFirstAsync<{ v: string }>('select v from t');
    await SecureStore.setItemAsync('probe', 'secure ok');
    const secure = await SecureStore.getItemAsync('probe');
    const file = new File(Paths.document, 'probe.txt');
    await file.write('file ok');
    const text = await file.text();
    return [row?.v, secure, text].join('; ');
  }} />;
}
