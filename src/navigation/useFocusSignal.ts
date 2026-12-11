import { useCallback, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';

/** A counter that grows each time the screen regains focus (not on its first focus). */
export function useFocusSignal() {
  const [signal, setSignal] = useState(0);
  const focused = useRef(false);
  useFocusEffect(useCallback(() => {
    if (focused.current) setSignal((value) => value + 1);
    focused.current = true;
  }, []));
  return signal;
}
