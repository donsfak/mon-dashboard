import { useState } from 'react';
import { API_BASE } from '../lib/api';
import type { SpeedResult } from '../types';

const STORAGE_KEY = 'mediahub_last_speed';

const readStored = <T,>(key: string, parse: (raw: string) => T): T | null => {
  try {
    const raw = localStorage.getItem(key);
    return raw ? parse(raw) : null;
  } catch {
    return null;
  }
};

// On-demand Ookla speedtest (~30 s). The last result survives reloads via localStorage.
export function useInternetSpeed() {
  const [speed, setSpeed] = useState<SpeedResult | null>(() => readStored(STORAGE_KEY, JSON.parse));
  const [testedAt, setTestedAt] = useState<Date | null>(() => readStored(`${STORAGE_KEY}_ts`, (s) => new Date(s)));
  const [running, setRunning] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  const measure = async () => {
    setRunning(true);
    setFailed(null);
    try {
      const res = await fetch(`${API_BASE}/network/orange-speed-test`, { method: 'POST' });
      if (res.status === 429) {
        setFailed('Un test vient d\'être lancé — réessaie dans 2 min');
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const { speedtest: r } = await res.json();
      if (!r?.success) throw new Error('No result');
      const result: SpeedResult = { download: r.download, upload: r.upload, latency: r.latency, isp: r.isp || null, server: r.name || null };
      const now = new Date();
      setSpeed(result);
      setTestedAt(now);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
        localStorage.setItem(`${STORAGE_KEY}_ts`, now.toISOString());
      } catch { /* storage unavailable — keep the in-memory result */ }
    } catch (err) {
      console.warn('Speed test failed:', err);
      setFailed('Le test a échoué');
    } finally {
      setRunning(false);
    }
  };

  return { speed, testedAt, running, failed, measure };
}
