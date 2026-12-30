import type { PluginClientContext, PluginSidebarItemProps } from "@getpaseo/plugin/client";
import { SidebarRow } from "@getpaseo/plugin/client/ui";

import { DashboardScreen } from "./client/dashboard";

const screenId = "dashboard";
const title = "PR Dashboard";

function DashboardItem({ openScreen, currentScreen }: PluginSidebarItemProps) {
  return <SidebarRow icon="GitPullRequest" active={currentScreen?.screenId === screenId} onPress={() => openScreen({ screenId })} />;
}

export default function contribute(client: PluginClientContext) {
  const removeScreen = client.addScreen({ id: screenId, title, Component: DashboardScreen });
  const removeSidebar = client.addSidebarHeaderItem({ id: screenId, title, Component: DashboardItem });
  const removeCommand = client.addCommandCenterItem({
    id: "open",
    title,
    context: "global",
    icon: "GitPullRequest",
    keywords: ["github", "pull request", "inbox", "review"],
    onSelect: ({ openScreen }) => openScreen({ screenId }),
  });
  return () => {
    removeCommand();
    removeSidebar();
    removeScreen();
  };
}
