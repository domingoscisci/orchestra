export type PanelTab = "team" | "tasks"

export const PANEL_TABS: PanelTab[] = ["team", "tasks"]

export function panelTabState(active: PanelTab, candidate: PanelTab) {
  const selected = active === candidate
  return { selected, tabIndex: selected ? 0 : -1 }
}

export function panelTabForKey(
  current: PanelTab,
  key: string,
): PanelTab | null {
  const index = PANEL_TABS.indexOf(current)
  if (key === "Home") return PANEL_TABS[0]
  if (key === "End") return PANEL_TABS[PANEL_TABS.length - 1]
  if (key === "ArrowRight") return PANEL_TABS[(index + 1) % PANEL_TABS.length]
  if (key === "ArrowLeft") {
    return PANEL_TABS[(index - 1 + PANEL_TABS.length) % PANEL_TABS.length]
  }
  return null
}
