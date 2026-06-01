import React from 'react';
import { Box, Text } from 'ink';
import { THEME } from './theme.js';

interface Props {
  model: string;
  remaining: number | null;
  fast: boolean;
  isRunning: boolean;
}

export function StatusBar({ model, remaining, fast, isRunning }: Props) {
  const shortModel = model.split('/').pop() ?? model;
  const remainingLabel = remaining != null ? `${remaining} left today` : '';
  const lowRequests = remaining != null && remaining < 40;

  return (
    <Box borderStyle="single" borderBottom borderTop={false} borderLeft={false} borderRight={false} paddingX={1}>
      <Text bold color={THEME.brand}>PULSE</Text>
      <Text> </Text>
      {fast && <Text color="yellow" bold>⚡ </Text>}
      <Text dimColor>{shortModel}</Text>
      <Text> </Text>
      {isRunning && <Text dimColor>● </Text>}
      <Box flexGrow={1} />
      {remainingLabel ? (
        <Text color={lowRequests ? THEME.warning : undefined} dimColor={!lowRequests}>
          {remainingLabel}
        </Text>
      ) : null}
    </Box>
  );
}
