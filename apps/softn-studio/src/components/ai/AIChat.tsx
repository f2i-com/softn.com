import React, { useState, useRef, useEffect } from 'react';
import { createPortal } from 'react-dom';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../../stores';
import { Icon } from '../common/Icon';
import { runAgentTurn } from '../../lib/agentOrchestrator';
import { buildFromBrief } from '../../lib/agent/buildFromBrief';
import { activeAgentRunId, answerAgentQuestion, isRunLive, revertChatTurn, stopAgentRun, turnRevertState } from '../../lib/agent/runAgent';
import { isReadableRun, RunTimeline } from './RunTimeline';
import { FailureNextStep } from './FailureNextStep';
import { sessionUse } from '../../lib/agent/sessionUse';
import { hasGameFiles } from '../../lib/sourceKinds';
import { HANDOFF_TTL_MS } from '@softn/bundle-format/handoff';
import { dismissPlayerOffer, playerOffer, type PendingPlayerFiles } from '../../lib/agent/gamePlayer';
import { canReviewPublish, dismissPublishReview, type PublishReviewFiles } from '../../lib/agent/publishReview';
import { StudioPublishDialog } from '../common/StudioPublishDialog';
import type { ChatMessage } from '../../types/studio';
import { AIStatusPill, openSetupFor, useAIReadiness } from './AIStatusPill';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { randomUUID } from '@softn/bundle-format/crypto';

function PublishReview({ runId, files }: { runId: string; files: PublishReviewFiles }) {
  const [open, setOpen] = useState(false);
  const available = useWorkspaceStore(() => canReviewPublish(runId, files));
  const blocked = useWorkspaceStore(state => state.errors.some(e => e.level === 'error'));
  if (!available) return null;
  if (open) {
    return createPortal(
      <StudioPublishDialog isOpen onClose={() => { dismissPublishReview(files); setOpen(false); }} />,
      document.body,
    );
  }
  return (
    <button type="button" aria-haspopup="dialog" className="st-btn st-btn-primary"
      disabled={blocked} title={blocked ? 'Resolve the errors in Problems first' : 'Review the public listing before submitting'}
      onClick={() => setOpen(true)}>
      <Icon name="upload" size={14} /> Review publishing
    </button>
  );
}

function PlayerLink({ runId, files }: { runId: string; files: PendingPlayerFiles }) {
  const name = useWorkspaceStore(s => s.projectName);
  const offer = playerOffer(runId, files, name);
  const [closed, setClosed] = useState(false);
  useEffect(() => {
    if (!offer?.ok) return;
    const expiry = offer.ready.stagedAt + HANDOFF_TTL_MS - Date.now();
    const timer = window.setTimeout(() => setClosed(true), Math.max(0, expiry));
    return () => window.clearTimeout(timer);
  }, [offer]);
  if (closed || !offer) return null;
  if (!offer.ok) return <p className="st-run-notice" role="status">{offer.message}</p>;
  return (
    <a href={offer.ready.url} target="_blank" rel="noopener noreferrer"
      className="st-btn st-btn-primary" onClick={() => {
        dismissPlayerOffer(files);
        window.setTimeout(() => setClosed(true), 0);
      }}>
      <Icon name="play" size={14} /> Play in universal player
    </a>
  );
}

export const AIChat: React.FC<{
  /** Show the settings where they are not a panel that takes the chat's place (a phone's tab). */
  onOpenSettings?: () => void;
}> = ({ onOpenSettings }) => {
  const {
    messages, agentState, addMessage,
    tokensUsed, iterationsUsed, maxIterations, tokenBudget,
    currentStep,
    draftMessage: input, setDraftMessage: setInput,
  } = useAIStore();
  const readiness = useAIReadiness();
  // The two fields alone: taken as the whole store, every line of the log drew every run of the
  // conversation again, and a run logs as it goes.
  const blueprint = useWorkspaceStore((s) => s.blueprint);
  const brief = useWorkspaceStore((s) => s.brief);
  const hasExistingPages = blueprint?.pages.some((page) => page.layout === 'imported');
  // A turn that committed files did so as one VFS transaction under the
  // message's transactionId. The message offers to revert it — the whole
  // turn, by id, not "whatever the AI did last" — from the undo journal saved
  // with the project, so it still works after a reload.
  const journal = useVFSStore((s) => s.journal);
  const files = useVFSStore((s) => s.files);
  const isGame = hasGameFiles(files);
  const lastRun = messages.at(-1)?.run;
  const buildOffer = brief ? `Build ${brief.appName} as the brief describes` : '';
  const gameSuggestions = [
    'Inspect the scene and check that every pickup is reachable',
    'Turn the level into a moonlit obstacle course',
    files.has('backend/schema.sql') ? 'Show the best scores after a win' : 'Add a score API with XDB SQLite and save each win',
  ];
  const [revertNotice, setRevertNotice] = useState<{ id: string; text: string } | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const revertTurn = (message: ChatMessage) => {
    const id = message.transactionId!;
    const result = revertChatTurn(message.id);
    const ws = useWorkspaceStore.getState();
    if (!result.ok) {
      setRevertNotice({ id, text: result.reason });
      ws.addConsoleOutput(`[AI] Revert refused: ${result.reason}`);
      return;
    }
    setRevertNotice({ id, text: `Reverted ${result.paths.length} file(s): ${result.paths.join(', ')}` });
    ws.addConsoleOutput(`[AI] Reverted turn: ${result.paths.join(', ')}`);
  };

  // Finishing a save can reveal the player link and summary without adding
  // another message. Follow them too, but leave an empty chat at its title.
  useEffect(() => {
    if (scrollRef.current && messages.length > 0) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, agentState]);

  // A run waiting on a question takes the next message as its answer.
  const waitingRun = (() => {
    const id = activeAgentRunId();
    if (!id || !isRunLive(id)) return null;
    const run = messages.find((m) => m.run?.id === id)?.run;
    return run && run.status === 'waiting' && run.question && !run.question.confirm ? run : null;
  })();

  const handleSend = () => {
    const text = input.trim();
    if (!text || agentState !== 'idle') return;
    if (waitingRun) {
      setInput('');
      void answerAgentQuestion(waitingRun.id, text);
      return;
    }
    if (!hasProvider) { openSettings(); return; }
    // The setup dialog preserves the build request. Sending that untouched
    // draft afterwards should run the brief, not submit a generic edit.
    if (!messages.length && brief && blueprint && !hasExistingPages && text === buildOffer && buildFromBrief()) {
      setInput('');
      return;
    }
    const msg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    addMessage(msg);
    setInput('');
    runAgentTurn();
  };

  // The box is disabled while the agent works, and a browser takes the focus from a control
  // that becomes disabled: after a message sent with Enter the focus fell to the page and
  // stayed there, so the next message began with finding the box again. When the run that
  // Enter started stops working, the box takes the focus back, unless the person has put it
  // somewhere in the meantime, or is on a touch screen, where focus would raise the keyboard
  // over the result they are waiting to see.
  const sentFromKeyboard = useRef(false);
  useEffect(() => {
    if (agentState !== 'idle' || !sentFromKeyboard.current) return;
    sentFromKeyboard.current = false;
    const active = document.activeElement;
    const touch = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
    if (!touch && (!active || active === document.body)) inputRef.current?.focus();
  }, [agentState]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Enter also commits an IME candidate. Safari can report composition as
    // finished on that keydown but still marks it with the IME key code.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sentFromKeyboard.current = Boolean(input.trim()) && agentState === 'idle';
      handleSend();
    }
  };

  // Ready means a provider and a model: sending with less opens the setup
  // for what is missing, and keeps the message as it was typed.
  const hasProvider = readiness.state === 'ready';
  /** The card that says what the AI is missing is showing (a hosted editor's AI is its host's: no card). */
  const needsSetup = !hasProvider && !isHostedEditor();
  const openSettings = () => openSetupFor(readiness);
  /** What the session has used of its limits, or null while it has used nothing. */
  const use = sessionUse({ iterationsUsed, maxIterations, tokensUsed, tokenBudget });

  const sendSuggestedPrompt = (text: string) => {
    if (agentState !== 'idle') return;
    // With a draft in progress, leave the combined request in the composer for review.
    if (input.trim() && input !== text) {
      if (!input.endsWith(`\n\n${text}`)) setInput(`${input}\n\n${text}`);
      inputRef.current?.focus();
      return;
    }
    if (!hasProvider) { setInput(text); openSettings(); return; }
    const msg: ChatMessage = {
      id: randomUUID(),
      role: 'user',
      content: text,
      timestamp: Date.now(),
    };
    addMessage(msg);
    setInput('');
    runAgentTurn();
  };

  // A project laid out from the brief and not built yet: the build is the run the brief
  // wizard's approval starts, with the brief as its request, not an edit run that happens to
  // say "build". Without a provider it waits as the draft, and the setup opens.
  const buildTheBrief = () => {
    if (agentState !== 'idle') return;
    if (!hasProvider) {
      if (!input.trim()) setInput(buildOffer);
      openSettings();
      return;
    }
    if (!buildFromBrief()) sendSuggestedPrompt(buildOffer);
    // The offer may be waiting in the box from a press made before there was a provider.
    else if (input === buildOffer) setInput('');
  };

  return (
    <div style={styles.container} className="st-chat">
      {/* One line: which model answers, and what the session has used of its limits. It was
          three rows above every conversation: "0/15 runs | 0 tokens" before anything had run,
          and two pills ("Plan ready", "2 pages") that said what the Pages panel and the greeting
          below already say. With nothing to say (no provider, nothing used) there is no line. */}
      {(hasProvider || use) && (
        <div style={styles.providerBar} data-chat-header>
          {/* Missing a provider or a model, the card below says so and has
              the button; the pill would be a second copy of it. */}
          {hasProvider && <AIStatusPill />}
          {/* The session's counts (stores/aiStore.ts): they start again when a project is opened.
              Quiet while there is room, and in the warning colour when the limit is close. */}
          {use && (
            <span
              style={{ ...styles.use, ...(use.level === 'near' ? styles.useNear : use.level === 'spent' ? styles.useSpent : {}) }}
              data-level={use.level}
              title="AI runs and tokens used this session. The limits are in Settings, under Budget limits."
            >
              {use.text}
            </span>
          )}
        </div>
      )}

      {/* What the AI is missing, and the one button that fixes it. */}
      {/* A hosted editor's AI is its host's; there is no setup to open. */}
      {needsSetup && (
        <div style={styles.setupWrap}>
          <div className="st-ai-cta" role="region" aria-label="AI setup">
            <h3 className="st-ai-cta-title">
              {readiness.state === 'no-model' ? `Choose a model for ${readiness.name}` : readiness.state === 'unselected' ? 'Choose a provider' : 'Connect an AI provider'}
            </h3>
            <p>
              {readiness.state === 'no-model'
                ? 'This provider has no model chosen. Pick one of the models it offers, and the AI is ready.'
                : readiness.state === 'unselected'
                  ? 'Pick which of your providers the AI should use.'
                  : isGame ? 'Play and edit the scene now. Connect a model for agent changes.'
                  : 'The AI needs a model to write your app: one on this computer, or your own OpenAI or Anthropic key.'}
            </p>
            <button type="button" className="st-btn st-btn-primary st-btn-sm" onClick={openSettings}>
              <Icon name="key" size={14} />
              {readiness.state === 'no-model' ? 'Choose a model' : readiness.state === 'unselected' ? 'Choose a provider' : 'Connect a provider'}
            </button>
          </div>
        </div>
      )}

      {/* Messages.
          role="log" with a polite live region, because a conversation that
          appends silently is a conversation a screen reader user never hears:
          the model's reply, and any error it came back with, arrived on screen
          with nothing to announce them. Polite rather than assertive so a reply
          waits its turn instead of interrupting whatever is being read. */}
      <div
        ref={scrollRef}
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        aria-label="Conversation"
        style={styles.messages}
      >
        {messages.length === 0 && (
          <div style={needsSetup ? styles.emptyStateCompact : styles.emptyState}>
            {/* While the card above says what the AI is missing, the greeting is its title and the
                offers: with the picture and the three lines of text, a short window (1280 by 640)
                had the offer to build under the box the message is typed in. */}
            {!needsSetup && (
              <div style={styles.emptyIcon}>
                <Icon name="ai" size={32} color="var(--studio-accent)" />
              </div>
            )}
            <p style={styles.emptyTitle}>
              {isGame ? 'Create with the agent' : hasExistingPages ? 'What would you like to change?' : brief && blueprint ? 'Ready to build' : brief ? 'Ready to generate' : 'Describe your app'}
            </p>
            {!needsSetup && <p style={styles.emptyDesc}>
              {isGame
                ? 'Your game is ready to play. Ask the agent to change the level, gameplay or backend.'
                : hasExistingPages
                ? 'Ask about the existing source, change a screen, or add a feature.'
                : brief && blueprint
                ? 'The pages are laid out and waiting for their content. Ask the AI to build the app, or tell it what to change.'
                : brief
                ? 'Your brief is loaded. Send a message to start generating, or refine the details.'
                : 'Tell the AI what you want to build, or use the guided brief wizard for a structured approach.'
              }
            </p>}
            {!blueprint && (
              <div style={styles.suggestions}>
                {(brief
                  ? [
                      `Build ${brief.appName} based on my brief`,
                      'Generate the blueprint for review first',
                      'Start with the data model and pages',
                    ]
                  : [
                      'A task manager with categories and due dates',
                      'A recipe book with search and favorites',
                      'A habit tracker with streaks and charts',
                    ]
                ).map((s) => (
                  <button
                    key={s}
                    onClick={() => sendSuggestedPrompt(s)}
                    className="st-tap"
                    style={styles.suggestionBtn}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
            {blueprint && messages.length === 0 && (
              <div style={styles.suggestions}>
                {brief && !hasExistingPages && (
                  <button onClick={buildTheBrief} className={isGame ? 'st-btn st-btn-primary st-tap' : 'st-tap'}
                    title={isGame ? buildOffer : undefined} style={isGame ? undefined : styles.suggestionBtn}>
                    {isGame ? <><Icon name="sparkles" size={15}/>Build game from brief</> : buildOffer}
                  </button>
                )}
                {(isGame ? gameSuggestions : [
                  'Summarize how this app is put together before changing it',
                  'Improve the main page and make it feel more polished',
                ]).map((s) => (
                  <button
                    key={s}
                    onClick={() => sendSuggestedPrompt(s)}
                    className="st-tap"
                    style={styles.suggestionBtn}
                  >
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* The brief, after what there is to do with it, and inside the part that scrolls. It
            stood above the conversation at a fixed height: on a laptop screen, with the setup
            card above it too, that left the conversation about 200px, and the title and the
            build offer did not both fit in it. */}
        {brief && messages.length === 0 && (
          <div style={styles.briefContext}>
            <div style={styles.briefContextHeader}>
              <Icon name="file" size={13} color="var(--studio-accent)" />
              <span style={styles.briefContextTitle}>{isGame ? 'Game brief' : 'Brief'} · {brief.appName}</span>
            </div>
            <p style={styles.briefContextDesc}>{brief.description}</p>
            <div style={styles.briefTags}>
              {isGame ? <>
                <span style={styles.briefTag}>{files.has('game.ts') ? 'TypeScript' : 'JavaScript'}</span>
                {files.has('backend/schema.sql') && <span style={styles.briefTag}>XDB SQLite</span>}
              </> : <>
                <span style={styles.briefTag}>{brief.target}</span>
                <span style={styles.briefTag}>{brief.style}</span>
              </>}
              {brief.authNeeded && <span style={styles.briefTag}>auth</span>}
              {brief.pages.map((p) => (
                <span key={p} style={styles.briefTag}>{p}</span>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg) => msg.run ? (
          <div key={msg.id} style={styles.runWrap}>
            {isReadableRun(msg.run) ? <RunTimeline message={msg} live={isRunLive(msg.run.id)} active={activeAgentRunId() === msg.run.id} /> : <p className="st-run-reason">{msg.content || 'This run’s record could not be read.'}</p>}
          </div>
        ) : (
          <div
            key={msg.id}
            style={{
              ...styles.messageBubble,
              ...(msg.role === 'user' ? styles.userBubble : styles.aiBubble),
            }}
          >
            {msg.role === 'assistant' && (
              <div style={styles.aiAvatar}>
                <Icon name="ai" size={14} color="var(--studio-accent)" />
              </div>
            )}
            <div
              style={{
                ...styles.bubbleContent,
                ...(msg.role === 'user' ? styles.userContent : styles.aiContent),
              }}
            >
              <p style={styles.messageText}>{msg.content}</p>
              {msg.toolCalls && msg.toolCalls.length > 0 && (
                <div style={styles.toolCards}>
                  {msg.toolCalls.map((tc, i) => (
                    <div key={i} style={styles.toolCard}>
                      <div style={styles.toolCardHeader}>
                        <Icon
                          name={tc.status === 'success' ? 'check' : tc.status === 'error' ? 'x' : 'clock'}
                          size={12}
                          color={tc.status === 'success' ? 'var(--studio-text-muted)' : tc.status === 'error' ? 'var(--studio-error)' : 'var(--studio-warning)'}
                        />
                        <span style={styles.toolName}>{tc.tool}</span>
                      </div>
                      {tc.result && (
                        <pre style={styles.toolResult}>{tc.result}</pre>
                      )}
                    </div>
                  ))}
                </div>
              )}
              {msg.role === 'assistant' && msg.transactionId && (() => {
                const turn = turnRevertState(msg, journal, (path) => files.get(path)?.content);
                const notice = revertNotice?.id === msg.transactionId ? revertNotice.text : null;
                return (
                  <div style={styles.revertRow}>
                    {turn?.kind === 'available' ? (
                      <button
                        onClick={() => revertTurn(msg)}
                        disabled={agentState !== 'idle'}
                        title="Put back every file this turn changed, as one step"
                        style={styles.revertBtn}
                      >
                        <Icon name="undo" size={12} color="var(--studio-error)" />
                        Revert this turn
                      </button>
                    ) : (
                      !notice && (
                        <span style={styles.revertDone}>
                          {turn?.kind === 'unavailable' ? turn.reason : 'This turn is undone.'}
                        </span>
                      )
                    )}
                    {notice && <span role="alert" style={styles.revertDone}>{notice}</span>}
                  </div>
                );
              })()}
              {msg.tokens && (
                <span style={styles.tokenCount}>
                  {msg.tokens.input + msg.tokens.output} tokens
                </span>
              )}
            </div>
          </div>
        ))}

        {agentState === 'idle' && lastRun?.status === 'finished' && !lastRun.reverted && (
          <React.Fragment key={lastRun.id}>
            <PlayerLink runId={lastRun.id} files={files} />
            <PublishReview runId={lastRun.id} files={files} />
          </React.Fragment>
        )}
        {isGame && messages.length === 1 && messages[0].role === 'assistant' && !messages[0].run && (
          <div style={styles.suggestions}>
            {gameSuggestions.map((prompt) => (
              <button key={prompt} onClick={() => sendSuggestedPrompt(prompt)} className="st-tap" style={styles.suggestionBtn}>
                {prompt}
              </button>
            ))}
          </div>
        )}

        {agentState === 'building' && !messages.at(-1)?.run && (
          <div style={styles.typingIndicator}>
            <div style={styles.aiAvatar}>
              <Icon name="ai" size={14} color="var(--studio-accent)" />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <div style={styles.dots}>
                <span style={{ ...styles.dot, animationDelay: '0ms' }} />
                <span style={{ ...styles.dot, animationDelay: '150ms' }} />
                <span style={{ ...styles.dot, animationDelay: '300ms' }} />
              </div>
              {currentStep && (
                <span style={{ fontFamily: 'var(--studio-mono)', fontSize: 10, color: 'var(--studio-live)' }}>
                  {currentStep}
                </span>
              )}
            </div>
          </div>
        )}
      </div>

      {/* After a run that did not finish: what to do next, and the control to do it with. */}
      <FailureNextStep onOpenSettings={onOpenSettings} />

      {/* Input */}
      <div style={styles.inputArea}>
        <textarea
          aria-label="Message to AI"
          ref={inputRef}
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={waitingRun ? 'Answer the question above…' : isGame ? 'Ask the agent to change your game…' : blueprint ? 'Ask the AI to change your app…' : 'Describe the app you want to build…'}
          style={styles.textarea}
          rows={Math.min(5, input.split('\n', 5).length)}
          disabled={agentState !== 'idle'}
        />
        {agentState === 'building' ? (
          <button
            onClick={() => stopAgentRun()}
            className="st-tap"
            aria-label="Stop the agent"
            title="Stop the agent; what it already wrote stays"
            style={{ ...styles.sendBtn, background: 'var(--studio-error)' }}
          >
            <Icon name="x" size={16} color="var(--studio-bg)" />
          </button>
        ) : (
          <button
            onClick={handleSend}
            className="st-tap"
            aria-label="Send message"
            title="Send message"
            disabled={!input.trim() || agentState !== 'idle'}
            style={{
              ...styles.sendBtn,
              opacity: input.trim() && agentState === 'idle' ? 1 : 0.4,
              cursor: input.trim() && agentState === 'idle' ? 'pointer' : 'not-allowed',
            }}
          >
            <Icon name="send" size={16} color="var(--studio-bg)" />
          </button>
        )}
      </div>

      <style>{`
        @keyframes softn-dot-pulse {
          0%, 100% { opacity: 0.3; transform: scale(0.8); }
          50% { opacity: 1; transform: scale(1); }
        }
      `}</style>
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    minWidth: 0,
    overflowWrap: 'anywhere',
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
  },
  providerBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: '4px 10px',
    padding: '8px 14px',
    borderBottom: '1px solid var(--studio-border)',
    flexShrink: 0,
  },
  /** The session's use: small and dim, at the line's far end. */
  use: {
    marginLeft: 'auto',
    fontSize: 11.5,
    lineHeight: 1.4,
    color: 'var(--studio-text-dim)',
    fontVariantNumeric: 'tabular-nums',
  },
  useNear: {
    color: 'var(--studio-warning)',
    fontWeight: 500,
  },
  useSpent: {
    color: 'var(--studio-error)',
    fontWeight: 500,
  },
  setupWrap: {
    padding: '12px 14px 0',
    flexShrink: 0,
  },
  briefContext: {
    padding: '10px 12px',
    background: 'var(--studio-accent-soft)',
    border: '1px solid var(--studio-border)',
    borderRadius: 10,
    flexShrink: 0,
  },
  briefContextHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    marginBottom: 4,
  },
  briefContextTitle: {
    fontFamily: 'var(--studio-display)',
    fontSize: 13,
    fontWeight: 700,
    letterSpacing: '-0.01em',
    color: 'var(--studio-accent)',
  },
  briefContextDesc: {
    fontSize: 11,
    color: 'var(--studio-text-muted)',
    lineHeight: 1.4,
    margin: '0 0 6px',
    display: '-webkit-box',
    WebkitLineClamp: 2,
    WebkitBoxOrient: 'vertical',
    overflow: 'hidden',
  },
  briefTags: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 4,
  },
  briefTag: {
    padding: '2px 6px',
    fontFamily: 'var(--studio-mono)',
    fontSize: 10,
    color: 'var(--studio-accent)',
    background: 'var(--studio-accent-soft)',
    borderRadius: 4,
  },
  messages: {
    flex: 1,
    overflow: 'auto',
    minHeight: 0,
    padding: 14,
    display: 'flex',
    flexDirection: 'column',
    gap: 12,
  },
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    flex: 1,
    padding: 20,
    textAlign: 'center',
  },
  /** Under the setup card: the title and the offers, from the top, with no room given away. */
  emptyStateCompact: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    padding: '2px 6px 6px',
    textAlign: 'center',
  },
  emptyIcon: {
    width: 56,
    height: 56,
    borderRadius: 16,
    background: 'var(--studio-accent-soft)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 16,
  },
  emptyTitle: {
    fontFamily: 'var(--studio-display)',
    fontSize: 19,
    fontWeight: 700,
    letterSpacing: '-0.025em',
    color: 'var(--studio-text)',
    marginBottom: 6,
  },
  emptyDesc: {
    fontSize: 12,
    color: 'var(--studio-text-muted)',
    lineHeight: 1.5,
    maxWidth: 240,
    marginBottom: 16,
  },
  suggestions: {
    display: 'flex',
    flexDirection: 'column',
    gap: 6,
    width: '100%',
  },
  suggestionBtn: {
    overflowWrap: 'anywhere',
    padding: '8px 12px',
    fontSize: 12.5,
    color: 'var(--studio-text-muted)',
    background: 'var(--studio-bg)',
    border: '1px solid var(--studio-border)',
    borderRadius: 8,
    cursor: 'pointer',
    textAlign: 'left',
    transition: 'border-color 0.15s, color 0.15s',
    fontFamily: 'inherit',
  },
  runWrap: {
    display: 'flex',
    minWidth: 0,
  },
  messageBubble: {
    display: 'flex',
    gap: 8,
    maxWidth: '100%',
  },
  userBubble: {
    justifyContent: 'flex-end',
  },
  aiBubble: {
    justifyContent: 'flex-start',
  },
  aiAvatar: {
    width: 26,
    height: 26,
    borderRadius: 8,
    background: 'var(--studio-accent-soft)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  bubbleContent: {
    maxWidth: '85%',
    borderRadius: 12,
    padding: '8px 12px',
  },
  userContent: {
    background: 'var(--studio-accent)',
    // The accent is the ink inverted — light in the dark theme, dark in the
    // light one — so the page ground is the token that stays legible on it.
    color: 'var(--studio-bg)',
    borderBottomRightRadius: 4,
  },
  aiContent: {
    background: 'var(--studio-surface-hover)',
    color: 'var(--studio-text)',
    borderBottomLeftRadius: 4,
  },
  messageText: {
    fontSize: 13,
    lineHeight: 1.5,
    color: 'inherit',
    margin: 0,
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
  },
  toolCards: {
    display: 'flex',
    flexDirection: 'column',
    gap: 4,
    marginTop: 8,
  },
  toolCard: {
    background: 'var(--studio-surface)',
    borderRadius: 6,
    padding: '6px 8px',
    border: '1px solid var(--studio-border-subtle)',
  },
  toolCardHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
  },
  toolName: {
    fontSize: 11,
    fontWeight: 600,
    color: 'var(--studio-text-muted)',
    fontFamily: 'var(--studio-mono)',
  },
  toolResult: {
    fontSize: 10,
    color: 'var(--studio-text-dim)',
    margin: '4px 0 0',
    whiteSpace: 'pre-wrap',
    fontFamily: 'var(--studio-mono)',
    maxHeight: 80,
    overflow: 'auto',
  },
  revertRow: {
    display: 'flex',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
  },
  revertBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 5,
    padding: '4px 8px',
    border: '1px solid var(--studio-border)',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--studio-error)',
    fontSize: 11,
    cursor: 'pointer',
    fontFamily: 'inherit',
  },
  revertDone: {
    fontFamily: 'var(--studio-mono)',
    fontSize: 10,
    color: 'var(--studio-text-dim)',
  },
  tokenCount: {
    display: 'block',
    fontFamily: 'var(--studio-mono)',
    fontSize: 9,
    color: 'inherit',
    opacity: 0.7,
    marginTop: 4,
    textAlign: 'right' as const,
  },
  typingIndicator: {
    display: 'flex',
    gap: 8,
    alignItems: 'center',
  },
  dots: {
    display: 'flex',
    gap: 4,
    padding: '8px 12px',
    background: 'var(--studio-surface-hover)',
    borderRadius: 12,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    // The agent is mid-turn here — this is the machine actually running.
    background: 'var(--studio-live)',
    display: 'inline-block',
    animation: 'softn-dot-pulse 1s ease-in-out infinite',
  },
  inputArea: {
    padding: 10,
    borderTop: '1px solid var(--studio-border)',
    display: 'flex',
    gap: 8,
    alignItems: 'flex-end',
    flexShrink: 0,
  },
  textarea: {
    flex: 1,
    minWidth: 0,
    fieldSizing: 'content',
    background: 'var(--studio-bg)',
    border: '1px solid var(--studio-border)',
    borderRadius: 10,
    padding: '10px 12px',
    color: 'var(--studio-text)',
    fontSize: 13,
    lineHeight: 1.4,
    resize: 'none',
    outline: 'none',
    fontFamily: 'inherit',
    minHeight: 40,
    maxHeight: 120,
  },
  sendBtn: {
    width: 36,
    height: 36,
    borderRadius: 10,
    background: 'var(--studio-accent)',
    border: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: 'opacity 0.15s',
    flexShrink: 0,
  },
};
