import { useCallback, useMemo, useState } from 'react';
import type { SilverArtifact } from '@corpus/contracts';
import type { CorpusStore } from '../app/useCorpus';
import { useToast } from '../app/Toasts';
import { iconForKind, statusClass, evidenceLabel, sourceLabel, agoLabel } from '../lib/kinds';
import { keyFor, TZ, prettyDate } from '../lib/time';
import { lineDiff } from '../lib/diff';
import { collapseTraceEvents } from '../lib/traces';
import { buildViews } from '../lib/stickyModel';
import { FieldStickies, useStickyOverlay } from '../components/FieldStickies';
import { StickyStudio } from '../components/StickyStudio';
import { TodayTrail } from '../features/desk/TodayTrail';
import { conceptPillLabel } from '../features/desk/trailViewModel';
import { buildLineages, riskNodes, type ConceptRead, type ConceptStatus } from '../features/vault/vaultViewModel';

export interface LivingDeskProps {
  store: CorpusStore;
  activeArtifactId: string | null;
  onSelectArtifact: (id: string) => void;
  onVerify: (conceptId: string) => void;
  onOpenStickyModal: () => void;
  onCloseDay: () => void;
  onShowProvenance: (id: string) => void;
  onGoVault: () => void;
  onGoMindmapConcept: (conceptId: string) => void;
  onOpenBridge?: () => void;
  /** Opens the Vault's 30-min Triage (interview prep) tab. */
  onGoTriage?: () => void;
  capsuleFrozen: boolean;
  /** When set, the desk shows a frozen day capsule instead of today. */
  day?: string | null;
  onReturnToday?: () => void;
}

export function LivingDesk(p: LivingDeskProps) {
  const { toast } = useToast();
  const snap = p.store.snapshot;
  const concepts = snap?.concepts ?? [];
  const artifacts = snap?.artifacts ?? [];
  const events = snap?.events ?? [];
  const [studioOpen, setStudioOpen] = useState(false);
  const [pulse, setPulse] = useState(false);
  const stickyApi = useStickyOverlay(snap?.health.mode ?? 'demo');
  const stickyViews = useMemo(
    () => buildViews(snap?.stickies ?? [], stickyApi.overlay, artifacts),
    [snap?.stickies, stickyApi.overlay, artifacts],
  );

  // Interview prep uses the same risk model as the Vault's 30-min Triage, so
  // the number on the button matches the plan it opens (top 5 = 30 minutes).
  const conceptsLite = useMemo(() => concepts.map((c) => ({ slug: c.slug, title: c.title, module: c.module })), [concepts]);
  const readConcept = useCallback((slug: string): ConceptRead => {
    const f = p.store.freshness(slug);
    return { status: p.store.conceptState(slug).status as ConceptStatus, band: f.band, percent: f.percent };
  }, [p.store]);
  const atRisk = useMemo(
    () => riskNodes(conceptsLite, buildLineages({ artifacts, events, links: snap?.conceptLinks ?? [], concepts: conceptsLite, read: readConcept }), readConcept).length,
    [conceptsLite, artifacts, events, snap?.conceptLinks, readConcept],
  );
  const prepTopics = Math.min(5, atRisk);

  const today = keyFor(new Date());
  const viewDay = p.day ?? today;
  const isPast = viewDay !== today;

  // Strict IST day bucket. The old rail mixed artifacts by insertion order,
  // which is exactly the "not dated-wise" defect reported in review.
  const dayEvents = useMemo(
    () => collapseTraceEvents(events.filter((e) => keyFor(e.ts) === viewDay && (e as { source?: string }).source !== 'system')),
    [events, viewDay],
  );

  const dayArtifactIds = useMemo(
    () => [...new Set(dayEvents.map((e) => e.artifactId).filter(Boolean) as string[])],
    [dayEvents],
  );
  const dayArtifacts = dayArtifactIds
    .map((id) => artifacts.find((a) => a.id === id))
    .filter((a): a is NonNullable<typeof a> => Boolean(a));
  const activeArtifact = artifacts.find((a) => a.id === p.activeArtifactId && (!isPast || dayArtifactIds.includes(a.id)))
    ?? dayArtifacts[dayArtifacts.length - 1]
    ?? artifacts[0]
    ?? null;

  // honesty mix for the visible day
  const dayConceptIds = [...new Set(dayEvents.map((e) => e.conceptId).filter(Boolean) as string[])];
  const counts = { owned: 0, borrowed: 0, ghost: 0 };
  for (const id of dayConceptIds) { const s = p.store.conceptState(id).status; if (s in counts) counts[s as keyof typeof counts]++; }
  const total = counts.owned + counts.borrowed + counts.ghost || 1;

  const activeConceptIds = activeArtifact ? p.store.conceptIdsForArtifact(activeArtifact.id) : [];
  const proofCount = dayEvents.filter((e) => e.evidence === 'proof').length;
  const watchMinutes = Math.round(dayEvents.reduce((s, e) => s + Number((e.payload as Record<string, unknown> | null)?.['watchMinutes'] ?? 0), 0));
  const openDoubts = stickyViews.filter((v) => v.status === 'open' && !v.takeaway && (v.signal === 'friction' || v.signal === 'insight')
    && (v.day === viewDay || (!isPast && (v.carriedTo === today || v.pinnedSticky)))).length;

  function openArtifact(id: string) {
    if (isPast) p.onReturnToday?.();
    p.onSelectArtifact(id);
    setPulse(true);
    window.setTimeout(() => setPulse(false), 900);
  }

  const viewDate = new Date(`${viewDay}T00:00:00`);
  const weekdayLabel = prettyDate(viewDate, { weekday: 'long' }).toUpperCase();
  const dateLabel = prettyDate(viewDate, { day: '2-digit', month: 'short', year: 'numeric' }).toUpperCase();

  return (
    <section className="view active" id="view-desk" aria-labelledby="viewTitleDesk">
      <div className="view-heading">
        <div>
          <div className="eyebrow">{weekdayLabel} / {isPast ? 'TIME CAPSULE' : 'FIELD NOTES'} / <span>{dateLabel}</span></div>
          <h1 id="viewTitleDesk">{isPast ? <>Capsule <em>—</em> <span>{prettyDate(viewDate, { month: 'short', day: 'numeric' })}.</span></> : <>Living Desk <em>—</em> <span>Today, in focus.</span></>}</h1>
          <p className="view-subtitle">{isPast
            ? 'A frozen day, reconstructed from the immutable Bronze ledger. Nothing here is invented after the fact.'
            : 'What’s really yours today, and what to fix before someone tests you.'}</p>
        </div>
        <div className="heading-meta">
          {!isPast && p.onGoTriage && (
            <button className="btn btn-dark desk-prep-cta" onClick={p.onGoTriage} title="Opens the 30-min Triage: your weakest topics, questions built from your own code, and a pack your AI can grill you with.">
              {atRisk
                ? <>Interview prep · {prepTopics} weakest topic{prepTopics === 1 ? '' : 's'} · 30 min</>
                : concepts.length ? <>Interview prep · nothing at risk</> : <>Interview prep · 30-min plan</>} <span aria-hidden>→</span>
            </button>
          )}
          <span className="live-label"><i /> {isPast ? 'HISTORICAL CAPSULE' : 'LIVE LOCAL VIEW'}</span><span className="mono">{dayEvents.length} traces {isPast ? 'that day' : 'today'}</span></div>
      </div>

      {isPast && (
        <div className="capsule-banner">
          <div>
            <b>Viewing {prettyDate(viewDate, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })}</b>
            <br /><small>Read-only capsule · {dayArtifacts.length} artifacts · {dayEvents.length} traces · resurrect is a view, not a rewrite</small>
          </div>
          <button onClick={() => p.onReturnToday?.()}>Return to today →</button>
        </div>
      )}

      {/* ── MEDALLION FLOW BAR ── one 52px strip, column-aligned with the
           grid below, so Bronze → Silver → Gold reads in two seconds. */}
      <MedallionStrip
        counts={counts}
        total={total}
        traces={dayEvents.length}
        proofCount={proofCount}
        watchMinutes={watchMinutes}
        conceptsToday={dayConceptIds.length}
        totalConcepts={concepts.length}
        isPast={isPast}
        mcpToolCount={6}
        onOpenBridge={p.onOpenBridge ?? (() => void 0)}
      />

      <div className="desk-grid desk-grid--bounded">
        <TodayTrail
          key={viewDay}
          store={p.store}
          events={dayEvents}
          isPast={isPast}
          dayLabel={prettyDate(viewDate, { month: 'short', day: 'numeric' })}
          activeArtifactId={activeArtifact?.id ?? null}
          onSelectArtifact={p.onSelectArtifact}
          onGoVault={p.onGoVault}
        />

        <section id="deskInspector" tabIndex={-1} className={`inspector panel${pulse ? ' is-pulsing' : ''}${activeArtifact ? ' is-stitched' : ''}`} aria-label="Artifact inspector">
          <div className="inspector-topline"><span className="eyebrow"><i className="mp-dot mp-silver" /> HOW THIS WAS MADE</span><span className="integrity-chip" title="SHA-256 content hash: this version is stored exactly as captured."><i /> UNCHANGED SINCE CAPTURE</span></div>
          {activeArtifact ? <Inspector artifact={activeArtifact} store={p.store} artifacts={artifacts} onVerify={p.onVerify} onShowProvenance={p.onShowProvenance} onToast={toast} /> : <div className="empty-state">No artifact selected.</div>}
        </section>

        <FieldStickies
          store={p.store}
          api={stickyApi}
          views={stickyViews}
          viewDay={viewDay}
          today={today}
          isPast={isPast}
          activeArtifact={activeArtifact}
          activeConceptIds={activeConceptIds}
          onOpenArtifact={openArtifact}
          onOpenConcept={p.onGoMindmapConcept}
          onVerify={p.onVerify}
          onOpenStudio={() => setStudioOpen(true)}
        />
      </div>

      <div className={`desk-dock ${isPast ? 'is-past' : ''} ${p.capsuleFrozen ? 'is-frozen' : ''}`} role="region" aria-label="Close the day">
        <div className="desk-dock-status">
          <span className="desk-dock-seal" aria-hidden>{isPast ? '▣' : p.capsuleFrozen ? '✓' : '✳'}</span>
          <span>
            <b>{isPast ? `${prettyDate(viewDate, { month: 'short', day: 'numeric' })}:` : 'Today:'}</b>{' '}
            {proofCount} verified run{proofCount === 1 ? '' : 's'} · {openDoubts} unresolved doubt{openDoubts === 1 ? '' : 's'} · {isPast ? 'sealed capsule (read-only)' : p.capsuleFrozen ? 'capsule frozen' : 'capsule not yet frozen'}
          </span>
        </div>
        <span className="desk-dock-foot mono" title="Bronze is append-only; Gold is rebuilt from it.">YOUR HISTORY CAN’T BE EDITED, NOT EVEN BY YOUR AI</span>
        {isPast
          ? <button className="btn btn-dark desk-dock-cta" onClick={() => p.onReturnToday?.()}>Return to today <span>→</span></button>
          : <button className="btn btn-dark desk-dock-cta" onClick={p.onCloseDay}>{p.capsuleFrozen ? 'Re-freeze capsule' : "Freeze today's capsule"} <span>→</span></button>}
      </div>

      {studioOpen && (
        <StickyStudio
          store={p.store}
          api={stickyApi}
          views={stickyViews}
          today={today}
          onClose={() => setStudioOpen(false)}
          onOpenArtifact={openArtifact}
          onOpenConcept={p.onGoMindmapConcept}
        />
      )}
    </section>
  );
}

function Inspector({ artifact, store, artifacts, onVerify, onShowProvenance, onToast }: { artifact: SilverArtifact; store: CorpusStore; artifacts: SilverArtifact[]; onVerify: (id: string) => void; onShowProvenance: (id: string) => void; onToast: (t: string, m?: string, tone?: 'neutral' | 'success' | 'warning') => void }) {
  const conceptId = store.conceptIdsForArtifact(artifact.id)[0];
  const conceptState = conceptId ? store.conceptState(conceptId) : null;
  const fresh = conceptId ? store.freshness(conceptId) : { percent: 0, band: 'rotting' as const, R: 0 };
  const evidence = store.artifactEvidence(artifact.id);
  const [showError, setShowError] = useState(false);
  const [showDiff, setShowDiff] = useState(false);
  const [diffAgainst, setDiffAgainst] = useState<number | null>(null);

  const versions = useMemo(() => artifacts.filter((a) => a.lineageKey === artifact.lineageKey).sort((a, b) => a.version - b.version), [artifacts, artifact.lineageKey]);
  const current = versions.find((v) => v.id === artifact.id) ?? artifact;
  const baseVersion = versions[0];
  const against = diffAgainst != null ? versions.find((v) => v.version === diffAgainst) : baseVersion;
  const diff = useMemo(() => lineDiff(against?.excerpt ?? '', current.excerpt ?? ''), [against, current]);

  const isError = store.snapshot?.events.some((e) => e.artifactId === artifact.id && Number((e.payload as Record<string, unknown> | null)?.['exitCode'] ?? 0) > 0) ?? false;
  const isBorrowed = conceptState?.status === 'borrowed';
  const isRotting = fresh.band === 'rotting';
  const codeText = artifact.excerpt || 'No extracted text stored. This artifact retains metadata and provenance.';
  const errEvents = (store.snapshot?.events ?? []).filter((e) => e.artifactId === artifact.id && (e.payload as Record<string, unknown> | null)?.['errorSignature']);
  const errSig = String((errEvents[0]?.payload as Record<string, unknown> | null)?.['errorSignature'] ?? 'Error');

  async function copyText(v: string, msg: string) { try { await navigator.clipboard.writeText(v); onToast(msg, 'Copied to clipboard.', 'success'); } catch { onToast('Clipboard unavailable', 'Select the text manually.', 'warning'); } }

  return (
    <>
      <div className="artifact-title-row">
        <div className="file-symbol">{iconForKind(artifact.kind)}</div>
        <div className="artifact-heading"><h2>{artifact.title}</h2><div className="artifact-subtitle"><span>{artifact.originPath || 'Manual capture'}</span><span>·</span><span>{agoLabel(artifact.lastTouched)}</span></div></div>
        <div className="version-selector" aria-label="Version history">
          {versions.slice(-4).map((v) => <button key={v.id} className={v.id === artifact.id ? 'active' : ''} onClick={() => onToast(`Version v${v.version}`, v.id === artifact.id ? 'You are viewing the current artifact.' : 'Earlier revision retained; real diff available.')}>v{v.version}</button>)}
        </div>
      </div>
      <div className="artifact-facts">
        <span className="concept-pill"><i />{conceptPillLabel(conceptId ? store.conceptTitle(conceptId) : undefined, store.snapshot?.concepts.find((c) => c.slug === conceptId)?.module)}</span>
        <span className={`evidence-badge evidence-${evidence}`}>{evidenceLabel(evidence)}</span>
        <span className="source-pill">{sourceLabel(artifactSource(store, artifact.id))}</span>
        <span className="hash-pill">SHA {artifact.contentHash.slice(0, 12)}</span>
      </div>
      <div className="artifact-status-row">
        <div className={`mastery-stamp ${statusClass(conceptState?.status)}`}><span className="mastery-ring" style={{ ['--ring' as string]: `${fresh.percent}%` }} /><span><b>{conceptState?.status ?? 'none'}</b><small>{fresh.band} · {fresh.percent}% fresh</small></span></div>
        <div className="proof-caption"><span className="eyebrow">STRONGEST PROOF</span><b>{evidenceLabel(evidence)}</b></div>
      </div>

      {/* REAL diff v1-v4 */}
      {versions.length > 1 && (
        <div className="code-window">
          <div className="code-window-bar"><span><i /><i /><i /></span><b>REAL DIFF v{against?.version ?? 1} → v{current.version}</b><button onClick={() => setShowDiff((v) => !v)}>{showDiff ? 'Hide diff' : 'Show diff ↗'}</button></div>
          {showDiff ? (
            <>
              <div className="filter-row" style={{ padding: '6px 10px' }}>
                {versions.map((v) => <button key={v.id} className={`filter-chip ${(against?.version ?? 1) === v.version ? 'active' : ''}`} onClick={() => setDiffAgainst(v.version)}>vs v{v.version}</button>)}
              </div>
              <pre><code>{diff.map((d, i) => `${d.type === 'add' ? '+' : d.type === 'del' ? '-' : ' '} ${d.text}`).join('\n') || 'No textual changes.'}</code></pre>
            </>
          ) : <pre><code>{codeText.slice(0, 5000)}</code></pre>}
        </div>
      )}

      {isError ? (
        <div className="error-card">
          <div className="error-card-head"><span>▸ NORMALIZED ERROR SIGNATURE</span><button onClick={() => setShowError((v) => !v)}>{showError ? 'Collapse trace ⌃' : 'Expand trace ⌄'}</button></div>
          <strong>{errSig}</strong><p>Observed across the immutable Bronze ledger · command exit code 1</p>
          <pre hidden={!showError}>{codeText}</pre>
        </div>
      ) : versions.length <= 1 ? (
        <div className="code-window">
          <div className="code-window-bar"><span><i /><i /><i /></span><b>{artifact.kind.toUpperCase()} / EXCERPT</b><button onClick={() => void copyText(codeText, 'Excerpt copied')}>Copy excerpt ↗</button></div>
          <pre><code>{codeText.slice(0, 5000)}</code></pre>
        </div>
      ) : null}

      {(isBorrowed || isRotting) && conceptId && (
        <div className="verify-card"><div className="verify-card-mark">?</div><div className="verify-card-copy"><span className="eyebrow">{isBorrowed ? 'NOT YOURS YET / MAKE IT YOURS' : 'FRESHNESS / REVIVE'}</span><b>{isBorrowed ? 'Could you explain the core idea without the patch?' : 'This concept is fading. Can you still reason it through?'}</b><small>One conceptual check, drawn from the syllabus node.</small></div><button className="btn btn-verify" onClick={() => onVerify(conceptId)}>Verify in 20s <span>→</span></button></div>
      )}

      <div className="inspector-foot">
        <div className="lineage-meta"><span className="eyebrow">LINEAGE</span><span>{artifact.lineageKey} · v{artifact.version} · {versions.length} version{versions.length === 1 ? '' : 's'}</span></div>
        <div className="inspector-actions">
          <button onClick={() => onShowProvenance(artifact.id)}>Provenance ↗</button>
          <button onClick={() => void copyText(artifact.contentHash, 'Hash copied')}>Copy hash</button>
          {conceptId && <button onClick={() => { void store.port.markArtifactAsRun({ artifactId: artifact.id }).then(() => store.refresh()); onToast('Proof claim recorded', 'Learner-claimed evidence, not an OS-verified run.', 'warning'); }}>Mark as run</button>}
        </div>
      </div>
    </>
  );
}

function artifactSource(store: CorpusStore, artifactId: string): string {
  const evs = (store.snapshot?.events ?? []).filter((e) => e.artifactId === artifactId);
  return evs[evs.length - 1]?.source ?? "manual";
}

// ---------------------------------------------------------------------------
// Medallion Flow Bar — one 52px strip whose three cells share the desk grid's
// column template, so each stage sits exactly over the column it describes.
// ---------------------------------------------------------------------------
interface MedallionStripProps {
  counts: { owned: number; borrowed: number; ghost: number };
  total: number;
  traces: number;
  proofCount: number;
  watchMinutes: number;
  conceptsToday: number;
  totalConcepts: number;
  isPast: boolean;
  mcpToolCount: number;
  onOpenBridge: () => void;
}
function MedallionStrip(m: MedallionStripProps) {
  const pct = (n: number) => `${(n / m.total) * 100}%`;
  return (
    <div className="medallion-strip" role="list" aria-label="Bronze to Silver to Gold pipeline">
      <div className="mp-stage mp-stage-bronze" role="listitem" tabIndex={0} data-tip="Bronze: every save, run, drop and watch, kept exactly as captured. Never overwritten.">
        <i className="mp-dot mp-bronze" />
        <span className="mp-name"><b>01 WHAT YOU DID</b> Bronze · raw trail</span>
        <span className="mp-stat">{m.traces} trace{m.traces === 1 ? '' : 's'} · append-only</span>
        <span className="mp-arrow" aria-hidden />
      </div>
      <div className="mp-stage mp-stage-silver" role="listitem" tabIndex={0} data-tip="Silver: duplicates merged, versions chained, large pastes flagged, each file linked to your syllabus.">
        <i className="mp-dot mp-silver" />
        <span className="mp-name"><b>02 HOW IT WAS MADE</b> Silver · versions</span>
        <span className="mp-stat">{m.proofCount} verified · {m.watchMinutes}m watched · {m.conceptsToday}/{m.totalConcepts} concepts {m.isPast ? 'that day' : 'today'}</span>
        <span className="mp-arrow" aria-hidden />
      </div>
      <div className="mp-stage mp-stage-gold" role="listitem" tabIndex={0} data-tip="Gold: owned = really yours, borrowed = AI did it, ghost = only watched. Rebuilt from your history.">
        <i className="mp-dot mp-gold" />
        <span className="mp-name"><b>03 WHAT’S YOURS</b> Gold · honesty mix</span>
        <span className="mp-honesty" role="img" aria-label={`${m.counts.owned} owned, ${m.counts.borrowed} borrowed, ${m.counts.ghost} ghost`}>
          <span className="mp-bar"><i className="hm-bar-owned" style={{ width: pct(m.counts.owned) }} /><i className="hm-bar-borrowed" style={{ width: pct(m.counts.borrowed) }} /><i className="hm-bar-ghost" style={{ width: pct(m.counts.ghost) }} /></span>
          <span className="mp-legend"><b className="hm-owned">{m.counts.owned}</b> owned · <b className="hm-borrowed">{m.counts.borrowed}</b> borrowed · <b className="hm-ghost">{m.counts.ghost}</b> ghost</span>
        </span>
        <button className="mp-mcp" onClick={m.onOpenBridge} title="Open AI Bridge (MCP)"><span className="bridge-dot" /> MCP {m.mcpToolCount}</button>
      </div>
    </div>
  );
}

export { TZ };
