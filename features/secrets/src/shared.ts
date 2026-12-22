export type SecretField = { name: string; value: string };
export type SecretMetadata = { id: string; name: string; appId?: string; cloudflare?: true };

/** Keep field association consistent with the vault's value-free refusals. */
export const secretSaveErrors = {
  name: 'Use 1–80 letters, numbers, dots, hyphens or underscores for a non-reserved name.',
  duplicate: 'That secret already exists in this scope. Use Replace.',
  value: 'Enter a secret value of up to 16,384 characters.',
  appId: 'Project not found.',
};

/** Tokens Jenzi itself reads. App entries override the matching Jenzi-wide token. */
export const wellKnownSecrets = [
  { key: 'github', name: 'GITHUB_TOKEN', title: 'GitHub token',
    lead: 'Lets Jenzi push your app’s source to GitHub.',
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
  { key: 'pages', name: 'GITHUB_PAGES_TOKEN', title: 'GitHub Pages token',
    lead: 'Publishes a public website. If absent, Jenzi uses the GitHub token for both repositories.',
    steps: [
      'Create a fine-grained token and choose Only select repositories.',
      'Select the public repository for the website, separate from the private source repository.',
      'Grant Contents: Read and write and Pages: Read and write. Generate the token and paste it here.',
    ],
    link: { label: 'Create a GitHub Pages token', href: 'https://github.com/settings/personal-access-tokens/new' } },
  { key: 'cloudflare', name: 'CLOUDFLARE_API_TOKEN', title: 'Cloudflare API token',
    lead: 'Verifies your Cloudflare Pages account and project. Verify the destination again after changing the token.',
    steps: [
      'Open API Tokens in your Cloudflare profile, then choose Create Token.',
      'Choose the account for the website and grant Cloudflare Pages edit access.',
      'Create the token and paste it here.',
    ],
    link: { label: 'Open Cloudflare API tokens', href: 'https://dash.cloudflare.com/profile/api-tokens' } },
] as const;
export type WellKnownKey = typeof wellKnownSecrets[number]['key'];
