import { BeingBuiltPage } from '../../shared/BeingBuiltPage';
import { appAdminSections, type AppAdminSection } from '../../shared/shell-pages';
import { adminSectionCopy } from './sections';

/** One App admin section for one app. The Admin is not built yet, so the page says what will be here. */
export function AppAdminPage({ appName, section }: { appName: string; section: AppAdminSection | undefined }) {
  return <BeingBuiltPage copy={adminSectionCopy[section ?? appAdminSections[0]]} scope={appName}
    note="Each app gets its own Admin, with its own sign-in, separate from Jenzi. This section appears here once it works." />;
}
