import { loadConfig } from '../config';
import { exportConfig, importConfig } from './configTransfer';
import { createGeneralSettings } from './generalSettings';
import { createProviderSettings, type ProviderSettingsDeps } from './providerSettings';

/** Everything the settings tab can do: providers, roles, safety, budget, export and import. */
export function createSettingsService(deps: ProviderSettingsDeps) {
  return {
    ...createProviderSettings(deps),
    ...createGeneralSettings(deps),
    exportText: () => exportConfig(loadConfig(deps.settings)),
    importText: (text: string, apply: boolean) =>
      importConfig(deps.settings, text, apply),
  };
}

export type SettingsService = ReturnType<typeof createSettingsService>;
