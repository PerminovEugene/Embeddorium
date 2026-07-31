import { WorkspaceReset } from "../components/settings/WorkspaceReset";
import { Page } from "../components/ui";

/**
 * Settings: workspace-wide maintenance.
 *
 * One section for now — the reset. Anything else that belongs here (connection
 * config, defaults) is served by env vars the API does not expose, so there is
 * nothing else to render without inventing controls that write nowhere.
 */
const SettingsPage = () => (
  <Page
    title="Settings"
    description="Maintenance actions that apply to the whole workspace."
  >
    <div className="mx-auto flex max-w-3xl flex-col gap-4">
      <WorkspaceReset />
    </div>
  </Page>
);

export default SettingsPage;
