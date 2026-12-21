// Must match "contributes" in package.json (checked by test/unit/manifest.test.ts).
export const CHAT_VIEW_ID = 'karigar.chatView';

export const COMMAND_IDS = {
  newTask: 'karigar.newTask',
  stop: 'karigar.stop',
  openSettings: 'karigar.openSettings',
  setApiKey: 'karigar.setApiKey',
  testConnection: 'karigar.testConnection',
  openLastReport: 'karigar.openLastReport',
  pickMode: 'karigar.pickMode',
  exportDebugBundle: 'karigar.exportDebugBundle',
  addMcpServer: 'karigar.addMcpServer',
  manageMcpServers: 'karigar.manageMcpServers',
  askAboutSelection: 'karigar.askAboutSelection',
  fixThis: 'karigar.fixThis',
} as const;

/** The requirement text of a demo run: how a saved run is known to be a demo. */
export const DEMO_REQUIREMENT = 'Demo: add a sum function with a test';

/** Only offered while the extension runs in development (F5), never in a packaged build. */
export const DEV_COMMAND_IDS = {
  demoPipeline: 'karigar.demoPipeline',
} as const;
