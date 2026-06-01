import React from 'react';
import { Box, Text, useInput } from 'ink';
import { THEME } from './theme.js';

interface Props {
  value: string;
  onChange: (val: string) => void;
  onSubmit: (val: string) => void;
  onClear: () => void;
  disabled: boolean;
  showHints: boolean;
  onToggleHints: () => void;
}

export function InputBar({ value, onChange, onSubmit, onClear, disabled, showHints, onToggleHints }: Props) {
  useInput((input, key) => {
    if (disabled) return;

    if (key.return) {
      const trimmed = value.trim();
      if (trimmed) {
        onSubmit(trimmed);
        onChange('');
      }
      return;
    }

    if (key.ctrl && input === 'k') {
      onClear();
      return;
    }

    if (input === '?') {
      onToggleHints();
      return;
    }

    if (key.backspace || key.delete) {
      onChange(value.slice(0, -1));
      return;
    }

    // Ignore control keys (arrows handled by ChatBox, Ctrl+C by Ink runtime)
    if (!key.ctrl && !key.meta && input) {
      onChange(value + input);
    }
  });

  return (
    <Box flexDirection="column">
      {showHints && (
        <Box paddingX={1}>
          <Text dimColor>{'↑↓'} scroll  Ctrl+C exit  Ctrl+K clear  ? hints</Text>
        </Box>
      )}
      <Box paddingX={1}>
        <Text color={THEME.brand}>{disabled ? '  ' : '> '}</Text>
        <Text>{value}</Text>
        {!disabled && <Text color={THEME.brand}>▌</Text>}
        {disabled && <Text dimColor>working...</Text>}
      </Box>
    </Box>
  );
}
