export function journal<T>(capacity: number) {
  const entries: T[] = [];
  let dropped = 0;
  return {
    add(entry: T) {
      entries.push(entry);
      if (entries.length > capacity) {
        entries.shift();
        dropped += 1;
      }
    },
    recent: () => ({ entries: entries.slice(), dropped }),
    clear() {
      entries.length = 0;
      dropped = 0;
    },
  };
}
