import { useEffect, useRef, useState } from 'react';
import { defaultMarkColors, isDefaultMarkColors, parseMarkColors, type MarkColors } from './markColors';
import { readStoredMarkColors, writeStoredMarkColors } from './markColorStorage';

type Chosen = { actorId: string | undefined; colors: MarkColors };

/** S24-D: my dot colors on this device. A choice shows at once and is kept; `unsaved` says that keeping it failed. */
export function useMarkColors(actorId: string | undefined) {
  const [chosen, setChosen] = useState<Chosen | null>(null);
  const [unsaved, setUnsaved] = useState(false);
  // Whose colors were changed here: a stored choice read late must not undo that.
  const changedFor = useRef<string | null>(null);
  // One write after another, so the last choice is the one kept.
  const writing = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    if (!actorId) return undefined;
    let current = true;
    void readStoredMarkColors(actorId).then((stored) => {
      const saved = parseMarkColors(stored);
      if (current && saved && changedFor.current !== actorId) setChosen({ actorId, colors: saved });
    }).catch(() => undefined); // The app's own colors show.
    return () => { current = false; };
  }, [actorId]);

  const change = (colors: MarkColors) => {
    setChosen({ actorId, colors });
    setUnsaved(false);
    if (!actorId) return;
    changedFor.current = actorId;
    const value = isDefaultMarkColors(colors) ? null : JSON.stringify(colors);
    writing.current = writing.current.then(() => writeStoredMarkColors(actorId, value)).catch(() => setUnsaved(true));
  };

  // Another account on this device does not see the last one's colors while its own are read.
  return { colors: chosen && chosen.actorId === actorId ? chosen.colors : defaultMarkColors, change, unsaved };
}
