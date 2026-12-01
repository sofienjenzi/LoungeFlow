let ctx: AudioContext | null = null;

/** Petit signal sonore (commande prête, nouvelle commande en poste) */
export function beep(kind: 'ready' | 'new' | 'error' = 'ready') {
  try {
    ctx = ctx ?? new AudioContext();
    const notes = kind === 'ready' ? [880, 1175] : kind === 'new' ? [660, 880, 660] : [220];
    notes.forEach((freq, i) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const t0 = ctx!.currentTime + i * 0.16;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(0.25, t0 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.14);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(t0);
      osc.stop(t0 + 0.15);
    });
  } catch {
    /* audio indisponible */
  }
}
