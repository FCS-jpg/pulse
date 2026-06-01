import React from 'react';
import { Box, Text, useStdout, useInput } from 'ink';
import type { TUIMessage } from './types.js';
import { THEME } from './theme.js';

interface Props {
  messages: TUIMessage[];
  streamingText: string | null; // live response being streamed, null when idle
  scrollOffset: number;
  onScroll: (delta: number) => void;
  showHints: boolean;
}

export function ChatBox({ messages, streamingText, scrollOffset, onScroll, showHints }: Props) {
  const { stdout } = useStdout();
  const rows = stdout.rows ?? 24;
  // Reserve: 1 status bar + 1 divider + 1 hints (if shown) + 1 input = 4 rows minimum
  const reservedRows = showHints ? 4 : 3;
  const visibleRows = Math.max(4, rows - reservedRows);

  useInput((_input, key) => {
    if (key.upArrow) onScroll(-1);
    if (key.downArrow) onScroll(1);
  });

  // Flatten messages into renderable lines — include live streaming text at the end
  const streamingLines: React.ReactElement[] = streamingText != null ? [
    <Box key="stream-gap" />,
    <Box key="stream-label" paddingX={1}><Text bold color="#00D9FF">Pulse</Text></Box>,
    ...(streamingText
      ? streamingText.split('\n').map((line, i) => (
          <Box key={`stream-${i}`} paddingX={1}><Text>{line}</Text></Box>
        ))
      : [<Box key="stream-thinking" paddingX={1}><Text dimColor>Thinking...</Text></Box>]
    ),
  ] : [];

  const lines = [...flattenToLines(messages), ...streamingLines];
  const totalLines = lines.length;
  const clampedOffset = Math.max(0, Math.min(scrollOffset, Math.max(0, totalLines - visibleRows)));
  const visibleLines = lines.slice(clampedOffset, clampedOffset + visibleRows);

  if (messages.length === 0) {
    return <EmptyState visibleRows={visibleRows} />;
  }

  return (
    <Box flexDirection="column" height={visibleRows} overflow="hidden">
      {visibleLines.map((line, i) => (
        <Box key={i}>{line}</Box>
      ))}
    </Box>
  );
}

// ── Empty state ─────────────────────────────────────────────────────────────

function EmptyState({ visibleRows }: { visibleRows: number }) {
  const padTop = Math.floor((visibleRows - 8) / 2);
  return (
    <Box flexDirection="column" height={visibleRows}>
      {Array.from({ length: Math.max(0, padTop) }).map((_, i) => <Box key={i} />)}
      <Text bold color={THEME.brand}> P U L S E</Text>
      <Text dimColor> The free AI coding agent.</Text>
      <Box />
      <Text dimColor> {'✦'} Reads and writes your code</Text>
      <Text dimColor> {'✦'} Runs shell commands safely</Text>
      <Text dimColor> {'✦'} Never costs a dollar</Text>
      <Box />
      <Text dimColor> Try: &quot;add tests to utils.ts&quot;</Text>
      <Text dimColor>      &quot;explain what loop.ts does&quot;</Text>
    </Box>
  );
}

// ── Flatten messages to renderable JSX lines ─────────────────────────────────

function flattenToLines(messages: TUIMessage[]): React.ReactElement[] {
  const lines: React.ReactElement[] = [];

  for (const msg of messages) {
    switch (msg.type) {
      case 'user':
        lines.push(<Box key={`${msg.id}-gap`} />);
        lines.push(
          <Box key={msg.id} paddingX={1}>
            <Text bold color={THEME.brand}>You</Text>
          </Box>
        );
        for (const line of msg.content.split('\n')) {
          lines.push(
            <Box key={`${msg.id}-${lines.length}`} paddingX={1}>
              <Text>{line}</Text>
            </Box>
          );
        }
        break;

      case 'assistant':
        lines.push(<Box key={`${msg.id}-gap`} />);
        lines.push(
          <Box key={`${msg.id}-label`} paddingX={1}>
            <Text bold color={THEME.brand}>Pulse</Text>
          </Box>
        );
        if (msg.pending) {
          lines.push(
            <Box key={`${msg.id}-thinking`} paddingX={1}>
              <Text dimColor>Thinking...</Text>
            </Box>
          );
        } else {
          for (const line of (msg.content || '').split('\n')) {
            lines.push(
              <Box key={`${msg.id}-${lines.length}`} paddingX={1}>
                <Text>{line}</Text>
              </Box>
            );
          }
        }
        break;

      case 'tool':
        lines.push(
          <Box key={msg.id} paddingX={1}>
            <Text dimColor>{'▶ '}{msg.name} {msg.label}</Text>
            {msg.status === 'running'
              ? <Text dimColor> ...</Text>
              : msg.status === 'done'
              ? <Text color={THEME.success}>  ✓</Text>
              : <Text color={THEME.error}>  ✗</Text>
            }
          </Box>
        );
        break;

      case 'shell-line':
        lines.push(
          <Box key={`${msg.id}-${lines.length}`} paddingX={2}>
            <Text dimColor>{msg.content}</Text>
          </Box>
        );
        break;

      case 'info':
        lines.push(
          <Box key={msg.id} paddingX={1}>
            <Text dimColor>{msg.content}</Text>
          </Box>
        );
        break;

      case 'error':
        lines.push(
          <Box key={msg.id} paddingX={1}>
            <Text color={THEME.error}>{msg.content}</Text>
          </Box>
        );
        break;
    }
  }

  return lines;
}
