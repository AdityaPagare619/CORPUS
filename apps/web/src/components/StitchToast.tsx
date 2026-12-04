export interface StitchState { show: boolean; title: string; message: string; steps: number; }

export function StitchToast({ stitch, onClose }: { stitch: StitchState; onClose: () => void }) {
  if (!stitch.show) return null;
  return (
    <div className="stitch-toast show" role="status" aria-live="polite">
      <div className="stitch-top"><span>BRONZE → SILVER → GOLD</span><button aria-label="Dismiss ingest status" onClick={onClose}>×</button></div>
      <div className="stitch-steps">
        {['bronze', 'silver', 'gold'].map((step, i) => (
          <div key={step} className={`stitch-step ${i < stitch.steps ? 'done' : ''}`} data-step={step}><i>{i + 1}</i><span><b>{step[0]!.toUpperCase() + step.slice(1)}</b><small>{i === 0 ? 'Immutable event logged' : i === 1 ? 'Artifact hashed + linked' : 'Memory projection updated'}</small></span></div>
        ))}
      </div>
      <div className="stitch-message"><b>{stitch.title}</b><span>{stitch.message}</span></div>
    </div>
  );
}
