import React from 'react';
import { Box, Text, useInput } from 'ink';
import { THEME } from './theme.js';

interface Props {
  prompt: string;
  preview: string;
  onAnswer: (yes: boolean) => void;
}

export function ConfirmModal({ prompt, preview, onAnswer }: Props) {
  useInput((input, key) => {
    if (input === 'y' || input === 'Y' || key.return) {
      onAnswer(true);
    } else if (input === 'n' || input === 'N' || key.escape) {
      onAnswer(false);
    }
  });

  const previewLines = preview.split('\n').slice(0, 20);
  const extra = preview.split('\n').length - 20;

  return (
    <Box flexDirection="column" paddingX={1} borderStyle="single" borderColor={THEME.warning}>
      <Text color={THEME.warning} bold>{prompt}</Text>
      <Box flexDirection="column" marginTop={1} marginBottom={1}>
        {previewLines.map((line, i) => (
          <Text key={i} dimColor>{line}</Text>
        ))}
        {extra > 0 && <Text dimColor>[and {extra} more lines...]</Text>}
      </Box>
      <Text>Proceed? <Text bold color={THEME.brand}>[y]</Text> Yes  <Text bold>n</Text> Cancel</Text>
    </Box>
  );
}
