import { useEffect } from 'react'
import { SetupWizard } from './setup/SetupWizard'
import { AnalyticsTab } from './tabs/AnalyticsTab'
import { ButtonTab } from './tabs/ButtonTab'
import { ConnectScreen } from './tabs/ConnectScreen'
import { OverviewTab } from './tabs/OverviewTab'
import { PlanTab } from './tabs/PlanTab'
import { ProductsTab } from './tabs/ProductsTab'
import { SettingsTab } from './tabs/SettingsTab'
import { useConnection } from './useConnection'

/** The connect screen, the setup wizard, or the open tab (ADR 323). */
export function App() {
  const controls = useConnection()
  const { connection } = controls
  const config = window.seeonwallSettings
  const connected = connection.status === 'connected'
  const showsSetup = connection.status === 'connected' && (config.tab === 'setup' || connection.setupPending)

  // The tab strip (ADR 208) is printed by PHP under the page title, hidden until the store is
  // connected. Connecting and disconnecting happen here without a reload, so the strip follows
  // the connection. The setup wizard is a page of its own, and no tab of the strip is the open one.
  useEffect(() => {
    const tabs = document.getElementById('seeonwall-tabs')
    if (tabs) tabs.hidden = !connected || showsSetup
  }, [connected, showsSetup])

  if (!connected) return <ConnectScreen controls={controls} />
  if (showsSetup) return <SetupWizard settingsUrl={config.overviewUrl ?? window.location.href} productsUrl={config.productsUrl} />

  switch (config.tab) {
    case 'products': return <ProductsTab />
    case 'button': return <ButtonTab />
    case 'plan': return <PlanTab />
    case 'analytics': return <AnalyticsTab />
    case 'settings': return <SettingsTab controls={controls} />
    default: return <OverviewTab controls={controls} />
  }
}
