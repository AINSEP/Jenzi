import manifest from '../package.json' with { type: 'json' };

// Screen libraries can be build-only and still provide a shared React context.
const packages = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
export const screenPackages = ['react', 'react-dom', ...packages.filter(name => name.startsWith('@jini-ai/'))];
