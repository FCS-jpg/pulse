export type TUIMessage =
  | { id: string; type: 'user'; content: string }
  | { id: string; type: 'assistant'; content: string; pending: boolean }
  | { id: string; type: 'tool'; name: string; label: string; status: 'running' | 'done' | 'error' }
  | { id: string; type: 'shell-line'; content: string }
  | { id: string; type: 'info'; content: string }
  | { id: string; type: 'error'; content: string }

let _counter = 0;
export function newId(): string {
  return String(++_counter);
}
