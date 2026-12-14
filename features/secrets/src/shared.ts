export type SecretMetadata = { id: string; name: string; appId?: string };

/** Tokens Jenzi itself reads. They are ordinary Jenzi-wide secrets stored under the name an env var would use. */
export const wellKnownSecrets = [
  { key: 'github', name: 'GITHUB_TOKEN', title: 'GitHub token',
    lead: 'Lets Ship push your app’s source to GitHub.',
    steps: [
      'Open GitHub’s new fine-grained token page (the button below).',
      'Name it Jenzi. Pick an expiry you are comfortable with.',
      'Repository access: choose Only select repositories, then pick the private repository for your app source. For GitHub Pages also pick the public repository.',
      'Permissions → Repository permissions: set Contents: Read and write. For GitHub Pages also set Pages: Read and write.',
      'Click Generate token, copy it (it starts with github_pat_), and paste it here.',
    ],
    link: { label: 'Create a GitHub token', href: 'https://github.com/settings/personal-access-tokens/new' } },
  { key: 'expo', name: 'EXPO_TOKEN', title: 'Expo access token',
    lead: 'Lets Jenzi start Expo cloud builds of your phone app.',
    steps: [
      'Sign in at expo.dev (a free account is enough).',
      'Open Account settings → Access tokens.',
      'Click Create token, name it Jenzi, and copy the token.',
      'Paste it here. Jenzi uses it only to start builds, which count against your Expo build quota.',
    ],
    link: { label: 'Open Expo access tokens', href: 'https://expo.dev/settings/access-tokens' } },
] as const;
export type WellKnownKey = typeof wellKnownSecrets[number]['key'];
