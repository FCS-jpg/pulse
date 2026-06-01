import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Box, useApp, useStdout } from 'ink';
import { StatusBar } from './StatusBar.js';
import { ChatBox } from './ChatBox.js';
import { InputBar } from './InputBar.js';
import { ConfirmModal } from './ConfirmModal.js';
import type { TUIMessage } from './types.js';
import { newId } from './types.js';
import { runAgentLoop } from '../agent/loop.js';
import type { Message } from '../providers/openrouter.js';
import { getCurrentModel, getTotalRemaining } from '../providers/openrouter.js';

interface Props {
  apiKey: string;
  projectMemory: string | null;
  fast: boolean;
  showHints: boolean;
  initialTask?: string; // run one task then enter interactive mode
}

interface ConfirmState {
  prompt: string;
  preview: string;
  resolve: (ok: boolean) => void;
}

export function App({ apiKey, projectMemory, fast, showHints: initialShowHints, initialTask }: Props) {
  const { exit } = useApp();
  const { stdout } = useStdout();

  const [messages, setMessages] = useState<TUIMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [scrollOffset, setScrollOffset] = useState(0);
  const [confirmState, setConfirmState] = useState<ConfirmState | null>(null);
  const [showHints, setShowHints] = useState(initialShowHints);
  const [model, setModel] = useState(getCurrentModel());
  const [remaining, setRemaining] = useState<number | null>(null);
  // Live streaming text — separate from messages array so updates are clean
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);

  // Conversation history for the agent (OpenRouter message format)
  const historyRef = useRef<Message[]>([]);

  // Streaming: accumulate in a ref, flush to state every 80ms to limit re-renders
  const streamBufferRef = useRef('');
  const streamMsgIdRef = useRef<string | null>(null);

  // Session stats for exit summary
  const statsRef = useRef({ requests: 0, filesEdited: new Set<string>(), exchanges: 0 });

  // 80ms streaming flush — reads from ref, pushes to streamingText state
  useEffect(() => {
    const interval = setInterval(() => {
      if (!streamMsgIdRef.current) return;
      const buf = streamBufferRef.current;
      if (buf) setStreamingText(buf);
    }, 80);
    return () => clearInterval(interval);
  }, []);

  // Auto-scroll to bottom when new messages arrive
  useEffect(() => {
    setScrollOffset(Number.MAX_SAFE_INTEGER);
  }, [messages.length]);

  // Update model/remaining after each agent run
  useEffect(() => {
    setModel(getCurrentModel());
    setRemaining(getTotalRemaining());
  }, [isRunning]);

  // Promise-bridge confirm function (injected into agent tools)
  const confirmFn = useCallback(
    (prompt: string, preview: string): Promise<boolean> =>
      new Promise((resolve) => {
        setConfirmState({ prompt, preview, resolve });
      }),
    []
  );

  const handleConfirmAnswer = useCallback((yes: boolean) => {
    confirmState?.resolve(yes);
    setConfirmState(null);
  }, [confirmState]);

  const addMessage = useCallback((msg: TUIMessage) => {
    setMessages(prev => [...prev, msg]);
    return msg.id;
  }, []);

  const updateMessage = useCallback((id: string, update: Partial<TUIMessage>) => {
    setMessages(prev =>
      prev.map(m => m.id === id ? { ...m, ...update } as TUIMessage : m)
    );
  }, []);

  const runTask = useCallback(async (task: string) => {
    if (isRunning) return;
    setIsRunning(true);

    // Add user message
    addMessage({ id: newId(), type: 'user', content: task });

    // Start streaming display
    const assistantId = newId();
    streamMsgIdRef.current = assistantId;
    streamBufferRef.current = '';
    setStreamingText('');
    setIsStreaming(true);

    // Track tool message IDs so we can update them when done
    const toolIds = new Map<string, string>();
    let toolCallIndex = 0;

    try {
      const updatedHistory = await runAgentLoop(
        task,
        historyRef.current,
        apiKey,
        projectMemory,
        {
          onToken(token) {
            streamBufferRef.current += token;
          },
          onToolStart(name, args) {
            // Flush streamed content into messages before showing tool block
            if (streamBufferRef.current) {
              addMessage({ id: assistantId, type: 'assistant', content: streamBufferRef.current, pending: false });
            }
            streamMsgIdRef.current = null;
            streamBufferRef.current = '';
            setStreamingText('');
            setIsStreaming(false);

            const label =
              name === 'read_file' || name === 'write_file' ? (args.path ?? '')
              : name === 'run_shell' ? (args.command ?? '')
              : name === 'search_code' ? (args.query ?? '')
              : (args.path ?? '');

            const toolMsgId = newId();
            const key = String(toolCallIndex++);
            toolIds.set(key, toolMsgId);
            setMessages(prev => [...prev, {
              id: toolMsgId, type: 'tool', name, label, status: 'running',
            } as TUIMessage]);
            if (name === 'write_file' && args.path) {
              statsRef.current.filesEdited.add(args.path);
            }
            statsRef.current.requests++;
          },
          onToolDone(_name, result) {
            const key = String(toolCallIndex - 1);
            const toolMsgId = toolIds.get(key);
            if (toolMsgId) {
              updateMessage(toolMsgId, { status: result.ok ? 'done' : 'error' } as Partial<TUIMessage>);
            }
          },
          onShellLine(line) {
            setMessages(prev => [...prev, {
              id: newId(), type: 'shell-line', content: line,
            } as TUIMessage]);
          },
          async onPreflightEstimate(estimate) {
            return new Promise((resolve) => {
              setMessages(prev => [...prev, {
                id: newId(),
                type: 'info',
                content: `⚡ This task: ${estimate}. Press y to continue, n to cancel.`,
              } as TUIMessage]);
              setConfirmState({
                prompt: `Estimated cost: ${estimate}`,
                preview: 'Continue with this task?',
                resolve,
              });
            });
          },
          confirmFn,
        },
        { fast }
      );

      // Finish streaming — get final content and add to messages
      const finalContent = streamBufferRef.current
        || updatedHistory.findLast(m => m.role === 'assistant' && !m.tool_calls)?.content
        || '';
      streamMsgIdRef.current = null;
      streamBufferRef.current = '';
      setStreamingText('');
      setIsStreaming(false);
      if (finalContent) {
        addMessage({ id: assistantId, type: 'assistant', content: finalContent, pending: false });
      }

      historyRef.current = updatedHistory;
      statsRef.current.exchanges++;
    } catch (err) {
      const msg = (err as Error).message;
      streamMsgIdRef.current = null;
      streamBufferRef.current = '';

      if (msg === 'ALL_MODELS_EXHAUSTED') {
        setMessages(prev => [...prev, {
          id: newId(), type: 'error',
          content: '⛔ All free models rate-limited. Resets at midnight UTC.',
        } as TUIMessage]);
      } else {
        setMessages(prev => [...prev, {
          id: newId(), type: 'error', content: `Error: ${msg}`,
        } as TUIMessage]);
      }
    } finally {
      setIsRunning(false);
      setModel(getCurrentModel());
      setRemaining(getTotalRemaining());
    }
  }, [isRunning, apiKey, projectMemory, fast, addMessage, updateMessage, confirmFn]);

  // Run initial task if provided
  useEffect(() => {
    if (initialTask) {
      void runTask(initialTask);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Project memory indicator
  useEffect(() => {
    if (projectMemory) {
      setMessages([{
        id: newId(), type: 'info', content: 'Project context loaded from .pulse.md',
      }]);
    }
  }, [projectMemory]);

  const terminalWidth = stdout.columns ?? 80;
  const isTooNarrow = terminalWidth < 60;

  if (isTooNarrow) {
    return (
      <Box><Box>{/* narrow terminal message rendered by index.ts before Ink starts */}</Box></Box>
    );
  }

  return (
    <Box flexDirection="column" height={stdout.rows}>
      <StatusBar
        model={model}
        remaining={remaining}
        fast={fast}
        isRunning={isRunning}
      />

      {confirmState ? (
        <ConfirmModal
          prompt={confirmState.prompt}
          preview={confirmState.preview}
          onAnswer={handleConfirmAnswer}
        />
      ) : (
        <ChatBox
          messages={messages}
          streamingText={isStreaming ? streamingText : null}
          scrollOffset={scrollOffset}
          onScroll={(delta) => setScrollOffset(o => Math.max(0, o + delta))}
          showHints={showHints}
        />
      )}

      <InputBar
        value={inputText}
        onChange={setInputText}
        onSubmit={(text) => { void runTask(text); }}
        onClear={() => {
          setMessages([]);
          historyRef.current = [];
        }}
        disabled={isRunning || !!confirmState}
        showHints={showHints}
        onToggleHints={() => setShowHints(h => !h)}
      />
    </Box>
  );
}
