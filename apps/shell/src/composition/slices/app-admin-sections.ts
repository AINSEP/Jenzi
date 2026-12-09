import type { BeingBuiltCopy } from '../../shared/BeingBuiltPage';
import type { AppAdminSection } from '../../shared/shell-pages';

/**
 * What each App admin section will hold, from the app-admin plan. None of it is built yet, so
 * these pages describe it rather than show controls that do nothing.
 */
export const adminSectionCopy: Record<AppAdminSection, BeingBuiltCopy> = {
  people: {
    title: 'People',
    summary: 'Who can sign in to this app, and what each person is allowed to do.',
    parts: [
      { name: 'Users', icon: 'user-settings-line', detail: 'The staff who run the app, starting with you as its owner. Separate from your Jenzi login.' },
      { name: 'Members', icon: 'group-line', detail: 'Visitors and customers who sign up to the app itself.' },
      { name: 'Roles', icon: 'shield-user-line', detail: 'What each user may do: edit content, publish, manage people.' },
    ],
  },
  content: {
    title: 'Content',
    summary: 'Change what the app shows without changing its code. The web and Expo apps read the same content.',
    parts: [
      { name: 'Pages', icon: 'pages-line', detail: 'Write a draft, preview it, then publish it.' },
      { name: 'Media', icon: 'image-line', detail: 'Images and files, kept private until a published page uses them.' },
      { name: 'Forms', icon: 'survey-line', detail: 'Contact and signup forms, with every submission saved once.' },
    ],
  },
  database: {
    title: 'Database',
    summary: 'Where this app keeps its data. Each app has its own, separate from other apps.',
    parts: [
      { name: 'Local data', icon: 'hard-drive-2-line', detail: 'A private SQLite file for this app while you build it.' },
      { name: 'Hosted data', icon: 'cloud-line', detail: 'Postgres, with Supabase as an option, when the app goes live.' },
      { name: 'Restore points', icon: 'history-line', detail: 'Copies of the data and media that you can preview and restore.' },
    ],
  },
  settings: {
    title: 'App settings',
    summary: 'This app’s own settings. Jenzi’s settings stay in the Jenzi tab.',
    parts: [
      { name: 'Identity', icon: 'id-card-line', detail: 'The app’s name, icon and web address.' },
      { name: 'Email', icon: 'mail-send-line', detail: 'How the app sends sign-in and form emails.' },
      { name: 'Activity', icon: 'file-list-3-line', detail: 'A log of who changed what in the app’s Admin.' },
    ],
  },
};
