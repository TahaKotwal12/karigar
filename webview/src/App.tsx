import { useEffect, useState } from 'react';
import { Announcer, useNews } from './a11y/Announcer';
import { chatNews } from './a11y/chatNews';
import type { Bridge } from './bridge';
import type { PipelineToHost } from './pipelineProtocol';
import type { ToHost } from './protocol';
import type { SettingsToHost } from './settingsProtocol';
import { useWelcome } from './welcome/useWelcome';
import { Welcome } from './welcome/Welcome';
import { ActOffer } from './components/ActOffer';
import { UndoBar } from './components/UndoBar';
import { Header } from './components/Header';
import { ModeSelector, PipelineHint, TrustBanner } from './components/ModeBar';
import { HistoryList } from './components/HistoryList';
import { InputBox } from './components/InputBox';
import { lastReply } from './components/ReadAloud';
import { StatusLine } from './components/StatusLine';
import { UsageBar } from './components/UsageBar';
import { Transcript } from './components/Transcript';
import { PipelineScreen } from './pipeline/PipelineScreen';
import { useActOffer } from './state/useActOffer';
import { useChat } from './state/useChat';

export function App({
  bridge,
}: {
  bridge: Bridge<ToHost | SettingsToHost | PipelineToHost>;
}) {
  const chat = useChat(bridge);
  const welcome = useWelcome(bridge);
  // The host decides the mode (it may refuse one, or the status bar may change it).
  const mode = chat.status.mode ?? 'act';
  const trusted = chat.status.trusted ?? true;
  const pipeline = mode === 'pipeline';
  const offer = useActOffer(chat, mode, trusted);
  // Built on the first visit and kept, so a run keeps showing while you look at the chat.
  const [visited, setVisited] = useState(false);
  useEffect(() => {
    if (pipeline) setVisited(true);
  }, [pipeline]);
  // Ask the host, after a pause in typing, whether the Pipeline would suit the request.
  const { draft, suggestMode, clearHint } = chat;
  useEffect(() => {
    if (pipeline) return;
    // The old hint was for older words.
    clearHint();
    const timer = setTimeout(() => suggestMode(draft), 400);
    return () => clearTimeout(timer);
  }, [draft, pipeline, suggestMode, clearHint]);
  const [dismissed, setDismissed] = useState<string>();
  // Sent or cleared: the next request gets a fresh look.
  useEffect(() => {
    if (draft === '') setDismissed(undefined);
  }, [draft]);
  const hint = !pipeline && chat.hint && chat.hint !== dismissed ? chat.hint : undefined;
  const news = useNews(
    {
      items: chat.items,
      loading: chat.loading,
      running: chat.running,
      waiting: chat.status.waiting ?? false,
    },
    chatNews,
  );
  const welcomeShown =
    welcome.show &&
    !chat.historyOpen &&
    !chat.loading &&
    chat.items.length === 0 &&
    !chat.running;
  return (
    <div className="app">
      <Announcer news={news} />
      <Header
        status={chat.status}
        historyOpen={chat.historyOpen}
        onNew={chat.newChat}
        onSettings={chat.openSettings}
        onPlugins={chat.openPlugins}
        onHistory={chat.toggleHistory}
      />
      {/* A Pipeline run shows its own totals; these are the chat's. */}
      {!pipeline && <UsageBar status={chat.status} />}
      {!trusted && <TrustBanner />}
      {visited && (
        <div className="pipeline-host" hidden={!pipeline}>
          <PipelineScreen bridge={bridge} />
        </div>
      )}
      {!pipeline &&
        (chat.historyOpen ? (
          <main>
            <HistoryList
              chats={chat.chats}
              busy={chat.running}
              onOpen={(id) => {
                // The list is about to go: carry on in the message box.
                document.querySelector<HTMLElement>('footer textarea')?.focus();
                chat.openChat(id);
              }}
              onDelete={chat.deleteChat}
              onRetry={chat.loadChats}
            />
          </main>
        ) : welcomeShown ? (
          <main>
            <Welcome flow={welcome} />
          </main>
        ) : (
          <Transcript
            items={chat.items}
            loading={chat.loading}
            onDecide={chat.decide}
            onViewDiff={chat.viewDiff}
          />
        ))}
      {!pipeline && hint && (
        <PipelineHint
          reason={hint}
          onUse={() => chat.setMode('pipeline')}
          onDismiss={() => setDismissed(hint)}
        />
      )}
      {!pipeline && chat.status.canUndo && !chat.running && (
        <UndoBar onUndo={chat.undo} />
      )}
      {offer.open && <ActOffer onSwitch={offer.switchAndSend} onAsk={offer.justAsk} />}
      <InputBox
        reply={lastReply(chat.items)}
        onDictate={chat.dictate}
        hidden={pipeline}
        modes={<ModeSelector mode={mode} trusted={trusted} onChange={chat.setMode} />}
        below={<StatusLine status={chat.status} />}
        attachments={chat.attachments}
        draft={chat.draft}
        running={chat.running}
        waiting={chat.status.waiting ?? false}
        commands={chat.commands}
        results={chat.files}
        onChange={chat.setDraft}
        onSend={offer.send}
        onStop={chat.stop}
        onSearch={chat.searchFiles}
      />
    </div>
  );
}
