import type { PluginView } from '../settingsProtocol';

/** The plug-in (MCP) servers. Adding and changing them happens in VS Code's menus. */
export function PluginsPanel({
  servers,
  onAdd,
  onManage,
}: {
  servers: PluginView[] | undefined;
  onAdd: () => void;
  onManage: () => void;
}) {
  if (!servers) return <p className="hint">Loading plug-ins…</p>;
  return (
    <>
      <p className="hint">
        Plug-ins give Karigar more tools in Act mode, such as reading a Figma design. It
        asks you before every use. Start a new chat after adding one.
      </p>
      {servers.length === 0 ? (
        <p className="hint">No server yet.</p>
      ) : (
        <ul className="providers">
          {servers.map((server) => (
            <li key={server.name}>
              <strong>{server.name}</strong>
              <div className="hint">
                {server.kind === 'address'
                  ? 'server address'
                  : 'program on this computer'}{' '}
                · {server.enabled ? 'on' : 'off'}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="row">
        <button type="button" onClick={onAdd}>
          Add a server
        </button>
        {servers.length > 0 && (
          <button type="button" className="secondary" onClick={onManage}>
            Manage servers
          </button>
        )}
      </div>
    </>
  );
}
