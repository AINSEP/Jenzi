# Expo Go offline catalog

Both files come unchanged from the MIT-licensed `expo` package pinned by
`examples/linked-task-list/package-lock.json`. The original import came from
`expo@58.1.1`. The linked-starter job checks the installed version against
Jenzi's SDK and compares the files byte for byte.

After the linked starter's locked install for an SDK upgrade, refresh from
the repository root in the cloud workspace.

```sh
cp examples/linked-task-list/node_modules/expo/{bundledNativeModules.json,LICENSE} features/preview/src/server/assets/expo/
```
