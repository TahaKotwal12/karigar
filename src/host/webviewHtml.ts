/**
 * The page the chat view loads. The content security policy allows only our own
 * stylesheet and the one script carrying this load's random number (nonce).
 */
export function renderWebviewPage(page: {
  cspSource: string;
  nonce: string;
  script: string;
  style: string;
  /** Which screen the page shows; the chat when missing. */
  view?: 'settings';
}): string {
  const { cspSource, nonce, script, style, view } = page;
  const policy = `default-src 'none'; style-src ${cspSource}; script-src 'nonce-${nonce}'; img-src data:;`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta http-equiv="Content-Security-Policy" content="${policy}">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <link rel="stylesheet" href="${style}">
  <title>Karigar</title>
</head>
<body${view ? ` data-view="${view}"` : ''}>
  <div id="root">Loading Karigar…</div>
  <script nonce="${nonce}" src="${script}"></script>
</body>
</html>`;
}
