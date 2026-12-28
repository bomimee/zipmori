import { useRef, useState } from 'react';
import { requestFor, useCommand, type PendingRequest } from './commands';
import { isStaleError } from './errors';

/**
 * What the last command answered, and where it is said (`at`): under the line being written, above the lists, or under
 * the row that was pressed. A list is longer than a phone's screen, so a failure said only above it would go unseen;
 * what a command did shows in the lists themselves and is said above them.
 */
export type Answer = { visit: number; at: string; notice?: string; error?: string };
export const FIELD = 'field';
export const ABOVE = 'above';
/** What a finished command says, and what it did to the value on screen (`useLoaded().change`). */
export type Done<Value> = { notice: string; change: (value: Value) => Value };

/**
 * S23-G, shared since S24-B: the commands of a screen that shows a list and changes it row by row. One runs at a time.
 * What it did shows at once and the list is then read again: add `asked` to the signal the list is loaded with. A
 * command that failed on the way keeps its request, so pressing again sends the same one; after one that is done, or
 * that someone else was first with, the next is a new request.
 */
export function useRowCommands(visit: number, describe: (error: unknown) => string, newId: () => string) {
  const [asked, setAsked] = useState(0);
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [busy, run] = useCommand();
  const pending = useRef<PendingRequest>(null);
  // What a command answered stays until the screen is shown again.
  const said = answer?.visit === visit ? answer : null;
  const say = (at: string, words: { notice?: string; error?: string }) => setAnswer({ visit, at, ...words });
  /** Takes back what was said, or only what was said there. */
  const hush = (at?: string) => setAnswer((current) => (at === undefined || current?.at === at ? null : current));
  // The command is part of what a request is told by: buying a line and taking it off send the same ids.
  const request = (command: string, input: unknown) => requestFor(pending, [command, input], newId);
  /** Runs `work` for the row `at` inside `run`; true when it did what it was asked. `words` puts another feature's refusal into words. */
  const settle = async <Value>(
    at: string, change: (update: (value: Value) => Value) => void, work: () => Promise<Done<Value>>, words = describe,
  ) => {
    setAnswer(null);
    let done = false;
    try {
      const result = await work();
      change(result.change);
      // The row that was pressed has moved or left.
      say(at === FIELD ? FIELD : ABOVE, { notice: result.notice });
      done = true;
    } catch (failure) {
      say(at, { error: words(failure) });
      // Anything else can be sent again as it is: the same request, so the server answers it once.
      if (!isStaleError(failure)) return false;
    }
    // Done, or the list is no longer as shown: the next command is a new request, and the list is read again.
    pending.current = null;
    setAsked((count) => count + 1);
    return done;
  };
  return { asked, busy, run, said, say, hush, request, settle };
}
