const KEYWORDS = [
  { word: 'breaking', weight: 1.2 },
  { word: 'urgent', weight: 1.1 },
  { word: 'fire', weight: 1.0 },
  { word: 'flood', weight: 1.0 },
  { word: 'attack', weight: 1.0 },
  { word: 'election', weight: 0.8 },
  { word: 'accident', weight: 0.9 },
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function deriveHighlightsFromSegments(segments = []) {
  if (!segments.length) {
    return [{ start: 0, end: 60, score: 0.55, title: 'Default Highlight' }];
  }

  const candidates = segments.map((seg, idx) => {
    const txt = String(seg.text || '').toLowerCase();
    let score = 0.45;
    for (const k of KEYWORDS) {
      if (txt.includes(k.word)) score += k.weight * 0.1;
    }
    score += Math.min(0.2, txt.length / 400);
    score = clamp(score, 0.1, 0.99);
    return {
      start: Number(seg.start || seg.start_seconds || 0),
      end: Number(seg.end || seg.end_seconds || Number(seg.start || 0) + 30),
      score: Number(score.toFixed(3)),
      title: idx === 0 ? 'Top Highlight' : `Highlight ${idx + 1}`,
    };
  });

  candidates.sort((a, b) => b.score - a.score);
  return candidates.slice(0, 5);
}
