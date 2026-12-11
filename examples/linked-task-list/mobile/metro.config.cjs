const { getDefaultConfig } = require('expo/metro-config');
const { resolve, sep } = require('node:path');
const { realpathSync } = require('node:fs');

const root = resolve(__dirname, '..');
const core = resolve(root, 'core');
const modules = realpathSync(resolve(root, 'node_modules'));
// The shared core is also built for the web, so it may not import react-dom, React Native or Expo.
const platformImport = /^(?:react-dom|react-native|expo|@expo|@react-native)(?:[-/]|$)/;
const config = getDefaultConfig(__dirname);
config.watchFolders = [core, modules];
config.resolver.nodeModulesPaths = [modules];
const upstream = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  if (context.originModulePath.startsWith(core + sep) && platformImport.test(name)) {
    throw new Error("core/ cannot import " + name + ". Put platform code in web/ or mobile/ and pass it to core through a port.");
  }
  return (upstream ?? context.resolveRequest)(context, name, platform);
};
module.exports = config;
