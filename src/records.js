// The best run so far, kept in the browser between visits. A private window or a
// browser that refuses storage just has no record, which is not a failure.

const KEY = 'zombie3d.best';

export function readBest() {
  try {
    const raw = localStorage.getItem(KEY);
    const data = raw ? JSON.parse(raw) : null;
    if (data && typeof data.score === 'number') {
      return { score: data.score, wave: typeof data.wave === 'number' ? data.wave : 0 };
    }
  } catch {
    // Storage can be full or switched off: the game plays on without a record.
  }
  return { score: 0, wave: 0 };
}

/// Saves the run if it beats the record, and says whether it did.
export function saveBest(score, wave) {
  const best = readBest();
  if (score <= best.score && wave <= best.wave) return { ...best, isNew: false };
  const next = { score: Math.max(score, best.score), wave: Math.max(wave, best.wave) };
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    // Nothing to do: the run is still shown, it just will not be remembered.
  }
  return { ...next, isNew: true };
}
