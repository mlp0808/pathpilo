import AppLayout from '../../components/AppLayout'
import DemoSettingsGate from '../../components/DemoSettingsGate'
import SettingsMobileNav from '../../components/settings/SettingsMobileNav'

export default function CompanySettingsLayout({ children }: { children: React.ReactNode }) {
  return (
    <AppLayout>
      <DemoSettingsGate>
        <SettingsMobileNav />
        {children}
      </DemoSettingsGate>
    </AppLayout>
  )
}
