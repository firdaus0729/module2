import { useState } from 'react';

type Story = {
  id: number;
  story_uuid: string;
  title: string;
  status: string;
  language: string;
  pending_jobs: number;
  clip_count: number;
  created_at: string;
};

type StoryDetail = {
  story: { id: number; title: string; status: string };
  jobs: Array<{ id: number; job_type: string; status: string; error_log: string | null }>;
  clips: Array<{ id: number; preset: string; status: string }>;
  transcript_segments: Array<{ id: number; text: string }>;
};

type Preset = {
  id: number;
  preset_key: string;
  display_name: string;
  aspect_ratio: string;
  duration_seconds: number;
  enabled: boolean;
  sort_order: number;
};

async function api<T>(path: string, token: string, options?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      Authorization: token ? `Bearer ${token}` : '',
      ...(options?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data as T;
}

function App() {
  const [token, setToken] = useState<string>(() => localStorage.getItem('module2_token') || '');
  const [stories, setStories] = useState<Story[]>([]);
  const [detail, setDetail] = useState<StoryDetail | null>(null);
  const [presets, setPresets] = useState<Preset[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [savingPreset, setSavingPreset] = useState(false);
  const [newPreset, setNewPreset] = useState({
    preset_key: '',
    display_name: '',
    aspect_ratio: '16:9',
    duration_seconds: 60,
    sort_order: 100,
  });

  const saveToken = () => {
    localStorage.setItem('module2_token', token.trim());
    setError('');
  };

  const loadStories = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api<Story[]>('/api/stories', token);
      setStories(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed loading stories');
    } finally {
      setLoading(false);
    }
  };

  const loadStoryDetail = async (id: string | number) => {
    setLoading(true);
    setError('');
    try {
      const data = await api<StoryDetail>(`/api/stories/${id}`, token);
      setDetail(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed loading story');
    } finally {
      setLoading(false);
    }
  };

  const loadPresets = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api<Preset[]>('/api/clip-presets', token);
      setPresets(data);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed loading presets');
    } finally {
      setLoading(false);
    }
  };

  const createOrUpsertPreset = async () => {
    setSavingPreset(true);
    setError('');
    try {
      await api('/api/clip-presets', token, {
        method: 'POST',
        body: JSON.stringify({ ...newPreset, enabled: true }),
      });
      setNewPreset({
        preset_key: '',
        display_name: '',
        aspect_ratio: '16:9',
        duration_seconds: 60,
        sort_order: 100,
      });
      await loadPresets();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed saving preset');
    } finally {
      setSavingPreset(false);
    }
  };

  const patchPreset = async (id: number, patch: Partial<Preset>) => {
    setSavingPreset(true);
    setError('');
    try {
      await api(`/api/clip-presets/${id}`, token, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      await loadPresets();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed updating preset');
    } finally {
      setSavingPreset(false);
    }
  };

  const deletePreset = async (id: number) => {
    const ok = window.confirm('Delete this preset?');
    if (!ok) return;
    setSavingPreset(true);
    setError('');
    try {
      await api(`/api/clip-presets/${id}`, token, { method: 'DELETE' });
      await loadPresets();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed deleting preset');
    } finally {
      setSavingPreset(false);
    }
  };

  return (
    <main className="min-h-screen bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 p-3 text-slate-100 sm:p-5 md:p-8">
      <div className="mx-auto max-w-7xl space-y-4 sm:space-y-6">
        <header className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 shadow-2xl backdrop-blur sm:p-6">
          <h1 className="text-3xl font-semibold tracking-tight md:text-4xl">NewzNow Module 2 Dashboard</h1>
          <p className="mt-2 text-sm text-slate-400 sm:text-base">Elegant control panel for stories, pipeline status, and clip presets.</p>
          <div className="mt-4 flex flex-col gap-3 lg:flex-row">
            <textarea
              className="min-h-24 w-full rounded-xl border border-slate-700 bg-slate-950/70 p-3 text-sm outline-none ring-indigo-500/70 placeholder:text-slate-500 focus:ring-2 lg:min-h-28"
              placeholder="Paste Module 1 JWT token"
              value={token}
              onChange={(e) => setToken(e.target.value)}
            />
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 lg:w-48 lg:grid-cols-1">
              <button onClick={saveToken} className="w-full rounded-xl bg-indigo-600 px-4 py-2 text-sm font-medium hover:bg-indigo-500 sm:text-base">Save token</button>
              <button onClick={loadStories} className="w-full rounded-xl bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600 sm:text-base">Load stories</button>
              <button onClick={loadPresets} className="w-full rounded-xl bg-slate-700 px-4 py-2 text-sm font-medium hover:bg-slate-600 sm:text-base">Load presets</button>
            </div>
          </div>
          {error && <p className="mt-3 rounded-lg border border-rose-500/50 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">{error}</p>}
          {loading && <p className="mt-3 text-sm text-slate-400">Loading...</p>}
        </header>

        <section className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
            <h2 className="mb-3 text-xl font-semibold">Stories</h2>
            <div className="space-y-2">
              {stories.length === 0 && <p className="text-sm text-slate-400">No stories loaded yet.</p>}
              {stories.map((s) => (
                <button
                  key={s.id}
                  onClick={() => loadStoryDetail(s.story_uuid || s.id)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-left transition hover:border-indigo-500/60 hover:bg-slate-900"
                >
                  <p className="break-words font-medium">{s.title}</p>
                  <p className="mt-1 break-words text-xs leading-relaxed text-slate-400">
                    {s.status} • clips {s.clip_count} • pending jobs {s.pending_jobs} • {new Date(s.created_at).toLocaleString()}
                  </p>
                </button>
              ))}
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
            <h2 className="mb-3 text-xl font-semibold">Story Detail</h2>
            {!detail ? (
              <p className="text-sm text-slate-400">Select a story to view jobs, clips, and transcript details.</p>
            ) : (
              <div className="space-y-4 text-sm">
                <div className="rounded-xl bg-slate-950/60 p-3">
                  <p className="break-words font-medium">{detail.story.title}</p>
                  <p className="text-slate-400">Status: {detail.story.status}</p>
                </div>
                <div>
                  <p className="mb-2 font-medium">Jobs</p>
                  <div className="space-y-1">
                    {detail.jobs.slice(0, 8).map((j) => (
                      <p key={j.id} className="text-slate-300">
                        {j.job_type} - <span className="text-slate-400">{j.status}</span>
                      </p>
                    ))}
                  </div>
                </div>
                <p className="break-words text-slate-400">
                  Clips: {detail.clips.length} • Transcript segments: {detail.transcript_segments.length}
                </p>
              </div>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-slate-800/80 bg-slate-900/70 p-4 sm:p-5">
          <h2 className="mb-3 text-xl font-semibold">Clip Presets</h2>
          <div className="mb-4 rounded-xl border border-slate-700/80 bg-slate-950/50 p-3">
            <p className="mb-3 text-sm text-slate-300">Create or upsert preset</p>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-5">
              <input
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/70"
                placeholder="preset_key"
                value={newPreset.preset_key}
                onChange={(e) => setNewPreset((p) => ({ ...p, preset_key: e.target.value }))}
              />
              <input
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/70"
                placeholder="display_name"
                value={newPreset.display_name}
                onChange={(e) => setNewPreset((p) => ({ ...p, display_name: e.target.value }))}
              />
              <input
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/70"
                placeholder="aspect_ratio"
                value={newPreset.aspect_ratio}
                onChange={(e) => setNewPreset((p) => ({ ...p, aspect_ratio: e.target.value }))}
              />
              <input
                type="number"
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/70"
                placeholder="duration_seconds"
                value={newPreset.duration_seconds}
                onChange={(e) => setNewPreset((p) => ({ ...p, duration_seconds: Number(e.target.value || 0) }))}
              />
              <input
                type="number"
                className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-indigo-500/70"
                placeholder="sort_order"
                value={newPreset.sort_order}
                onChange={(e) => setNewPreset((p) => ({ ...p, sort_order: Number(e.target.value || 0) }))}
              />
            </div>
            <button
              onClick={createOrUpsertPreset}
              disabled={savingPreset}
              className="mt-3 w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-60 sm:w-auto"
            >
              {savingPreset ? 'Saving...' : 'Save preset'}
            </button>
          </div>
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {presets.length === 0 && <p className="text-sm text-slate-400">Load presets to manage clip policy.</p>}
            {presets.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-700 bg-slate-950/50 p-3">
                <p className="break-words font-medium">{p.display_name}</p>
                <p className="mb-2 break-all text-xs text-slate-400">{p.preset_key}</p>
                <div className="grid gap-2">
                  <input
                    className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500/70"
                    defaultValue={p.display_name}
                    onBlur={(e) => {
                      const val = e.target.value.trim();
                      if (val && val !== p.display_name) patchPreset(p.id, { display_name: val });
                    }}
                  />
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <input
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500/70"
                      defaultValue={p.aspect_ratio}
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val && val !== p.aspect_ratio) patchPreset(p.id, { aspect_ratio: val });
                      }}
                    />
                    <input
                      type="number"
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500/70"
                      defaultValue={p.duration_seconds}
                      onBlur={(e) => {
                        const val = Number(e.target.value || 0);
                        if (val > 0 && val !== p.duration_seconds) patchPreset(p.id, { duration_seconds: val });
                      }}
                    />
                    <input
                      type="number"
                      className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-xs outline-none focus:ring-2 focus:ring-indigo-500/70"
                      defaultValue={p.sort_order}
                      onBlur={(e) => {
                        const val = Number(e.target.value || 0);
                        if (val > 0 && val !== p.sort_order) patchPreset(p.id, { sort_order: val });
                      }}
                    />
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    onClick={() => patchPreset(p.id, { enabled: !p.enabled })}
                    className={`flex-1 rounded-lg px-3 py-1.5 text-xs font-medium sm:flex-none ${p.enabled ? 'bg-emerald-700/60 text-emerald-200 hover:bg-emerald-700' : 'bg-slate-700 text-slate-200 hover:bg-slate-600'}`}
                  >
                    {p.enabled ? 'Disable' : 'Enable'}
                  </button>
                  <button
                    onClick={() => deletePreset(p.id)}
                    className="flex-1 rounded-lg bg-rose-700/70 px-3 py-1.5 text-xs font-medium text-rose-100 hover:bg-rose-700 sm:flex-none"
                  >
                    Delete
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>
    </main>
  );
}

export default App;
