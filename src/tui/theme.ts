// Pulse TUI design tokens — see DESIGN.md for full spec
export const THEME = {
  brand:    '#00D9FF', // Electric cyan — PULSE header, accents
  primary:  'white',   // User messages, primary content
  secondary: 'gray',   // Status bar, key hints, dim UI
  success:  'green',   // Checkmarks (✓), success states
  warning:  'yellow',  // Rate limit warnings, pre-flight estimates
  error:    'red',     // Error messages, all-models-exhausted
  pending:  'gray',    // 'Thinking...' placeholder
} as const;
