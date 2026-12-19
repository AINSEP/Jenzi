# Vendored Vue runtime

Jenzi uses the browser ESM runtime from the `vue@3.5.43` npm package for
offline Vue previews. Both files are copied byte for byte. Vue is MIT-licensed.

## SHA-256

```text
41cd1dce54e6396e7aa3fa8a4b60182f383ef73ae448d3f4a352522199dc4a44  vue.runtime.esm-browser.prod.js
1bb85cc9b13b81ef41c81c51866172fc345e0503c86726a6755b796590b70175  LICENSE
```

## Updating Vue

Update the Vue starter's pin and the Shell's exact `vue` devDependency together,
then refresh the pnpm lockfile and install. From `apps/shell`, run:

```sh
cp node_modules/vue/dist/vue.runtime.esm-browser.prod.js node_modules/vue/LICENSE assets/vue/
(cd assets/vue && sha256sum vue.runtime.esm-browser.prod.js LICENSE)
```

Update the version and both hashes above, and update the Vue starter fixture's
expected version. Commit the runtime, license, README, pins, and lockfile together.
