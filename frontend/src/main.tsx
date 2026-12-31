import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  ArrowDown, ArrowUp, ChevronDown, Circle, Eye, EyeOff, FileDown, FileUp, History, Image, Layers3,
  LogOut, MapPin, Menu, Minus, MousePointer2, Move, Pencil, Plus, Redo2, RotateCw, Save, Search, Settings2,
  Shapes, Trash2, Undo2, Upload, X, ZoomIn, ZoomOut,
} from "lucide-react";
import { studioApi, StudioApiError, loginHref } from "./api";
import { clearAllRecovery, clearRecovery, readRecovery, saveRecovery } from "./storage";
import { duplicateLayer, moveLayer, newLayerId, removeLayer, updateLayer } from "./state";
import type { Asset, Business, Geometry, LayerDocument, Project, ProjectDetail, StudioLayer, Version } from "./types";
import { cloneDocument, validateLayerDocument } from "./types";
import RealMap from "./RealMap";
import "./styles.css";

type Tool = "select" | "annotation" | "point" | "line" | "polygon";
type MobileSheet = "projects" | "layers" | "assets" | "properties" | null;

function csvRows(raw: string): Array<Record<string, string>> {
  const lines = raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((header) => header.trim().toLowerCase());
  return lines.slice(1).map((line) => { const cells = line.split(","); return Object.fromEntries(headers.map((header, index) => [header, cells[index]?.trim() ?? ""])); });
}

function LayerList({ document, selectedId, onSelect, onToggle, onMove, onDuplicate, onDelete }: { document: LayerDocument; selectedId: string | null; onSelect: (id: string) => void; onToggle: (id: string) => void; onMove: (id: string, direction: "up" | "down") => void; onDuplicate: (id: string) => void; onDelete: (id: string) => void; }) {
  return <div className="layer-list">{[...document.layers].reverse().map((layer, index) => <div key={layer.id} className={`layer-row ${selectedId === layer.id ? "selected" : ""}`}>
    <button className="layer-kind" onClick={() => onSelect(layer.id)} aria-label={`Select ${layer.name}`}><Layers3 size={14} /></button><button className="layer-name" style={{ border: 0, background: "transparent", textAlign: "left" }} onClick={() => onSelect(layer.id)}>{layer.name}</button>
    <div className="layer-actions"><button className="layer-action" onClick={() => onToggle(layer.id)} aria-label={layer.visible ? `Hide ${layer.name}` : `Show ${layer.name}`}>{layer.visible ? <Eye size={14} /> : <EyeOff size={14} />}</button>
      {index > 0 && <button className="layer-action" onClick={() => onMove(layer.id, "up")} aria-label="Move layer up"><ArrowUp size={13} /></button>}{index < document.layers.length - 1 && <button className="layer-action" onClick={() => onMove(layer.id, "down")} aria-label="Move layer down"><ArrowDown size={13} /></button>}
      {selectedId === layer.id && <><button className="layer-action" onClick={() => onDuplicate(layer.id)} aria-label="Duplicate layer"><FileDown size={13} /></button><button className="layer-action" onClick={() => onDelete(layer.id)} aria-label="Delete layer"><Trash2 size={13} /></button></>}
    </div>
  </div>)}</div>;
}

function Properties({ layer, assets, onChange, onDelete }: { layer: StudioLayer | null; assets: Asset[]; onChange: (patch: Partial<StudioLayer>) => void; onDelete: () => void; }) {
  if (!layer) return <div className="empty-inspector"><Settings2 size={22} /><br />Select an item on the map or in Layers to edit its properties.</div>;
  const numberValue = (value: string, fallback: number, min: number, max: number) => { const parsed = Number(value); return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback; };
  const textValue = (value: string, fallback: string) => value.trim() ? value : fallback;
  const position = layer.kind === "artwork" || layer.kind === "annotation" ? layer.position : layer.kind === "geometry" && layer.geometry.type === "Point" ? layer.geometry.coordinates : null;
  const updatePosition = (axis: 0 | 1, value: string) => {
    if (!position) return;
    const next: [number, number] = [...position] as [number, number];
    next[axis] = numberValue(value, position[axis], axis === 0 ? -180 : -90, axis === 0 ? 180 : 90);
    if (layer.kind === "geometry") onChange({ geometry: { ...layer.geometry, coordinates: next } } as Partial<StudioLayer>);
    else onChange({ position: next });
  };
  return <div className="inspector-scroll"><div className="inspector-section"><div className="eyebrow">Selected layer</div><div className="field"><label htmlFor="layer-name">Name</label><input id="layer-name" value={layer.name} onChange={(event) => onChange({ name: textValue(event.target.value, layer.name) })} /></div><div className="field"><label htmlFor="layer-category">Presentation category</label><input id="layer-category" value={layer.category ?? ""} placeholder="Optional category" onChange={(event) => onChange({ category: event.target.value.trim() ? event.target.value : undefined })} /></div><div className="two-col"><div className="field"><label htmlFor="min-zoom">Min zoom</label><input id="min-zoom" type="number" min="0" max="24" value={layer.minZoom} onChange={(event) => onChange({ minZoom: numberValue(event.target.value, layer.minZoom, 0, 24) })} /></div><div className="field"><label htmlFor="max-zoom">Max zoom</label><input id="max-zoom" type="number" min="0" max="24" value={layer.maxZoom} onChange={(event) => onChange({ maxZoom: numberValue(event.target.value, layer.maxZoom, 0, 24) })} /></div></div><div className="field"><label htmlFor="opacity">Opacity</label><div className="range-row"><input id="opacity" type="range" min="0" max="1" step=".05" value={layer.opacity} onChange={(event) => onChange({ opacity: numberValue(event.target.value, layer.opacity, 0, 1) })} /><span className="range-value">{Math.round(layer.opacity * 100)}%</span></div></div></div>
    {position && <div className="inspector-section"><div className="eyebrow">Position</div><div className="two-col"><div className="field"><label htmlFor="longitude">Longitude</label><input id="longitude" type="number" min="-180" max="180" step="any" value={position[0]} onChange={(event) => updatePosition(0, event.target.value)} /></div><div className="field"><label htmlFor="latitude">Latitude</label><input id="latitude" type="number" min="-90" max="90" step="any" value={position[1]} onChange={(event) => updatePosition(1, event.target.value)} /></div></div></div>}
    {layer.kind === "annotation" && <div className="inspector-section"><div className="field"><label htmlFor="annotation-text">Annotation text</label><textarea id="annotation-text" value={layer.text} onChange={(event) => onChange({ text: textValue(event.target.value, layer.text) })} /></div></div>}
    {layer.kind === "artwork" && <div className="inspector-section"><div className="field"><label htmlFor="artwork-asset">Asset</label><select id="artwork-asset" value={layer.assetId} onChange={(event) => onChange({ assetId: event.target.value || layer.assetId })}><option value="">Choose an asset</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></div><div className="two-col"><div className="field"><label htmlFor="art-width">Width (px)</label><input id="art-width" type="number" min="1" max="4096" value={layer.width} onChange={(event) => onChange({ width: numberValue(event.target.value, layer.width, 1, 4096) })} /></div><div className="field"><label htmlFor="art-height">Height (px)</label><input id="art-height" type="number" min="1" max="4096" value={layer.height} onChange={(event) => onChange({ height: numberValue(event.target.value, layer.height, 1, 4096) })} /></div></div><div className="field"><label htmlFor="rotation">Rotation</label><div className="range-row"><input id="rotation" type="range" min="-180" max="180" value={layer.rotation} onChange={(event) => onChange({ rotation: numberValue(event.target.value, layer.rotation, -3600, 3600) })} /><span className="range-value">{layer.rotation}°</span></div></div></div>}
    {layer.kind === "business" && <div className="inspector-section"><div className="field"><label htmlFor="business-asset">Optional marker asset</label><select id="business-asset" value={layer.assetId ?? ""} onChange={(event) => onChange({ assetId: event.target.value || undefined })}><option value="">No asset</option>{assets.map((asset) => <option key={asset.id} value={asset.id}>{asset.name}</option>)}</select></div><div className="field"><label htmlFor="highlight">Marker treatment</label><select id="highlight" value={layer.highlight} onChange={(event) => onChange({ highlight: event.target.value as "none" | "accent" | "ring" })}><option value="none">Standard pin</option><option value="accent">Navy accent</option><option value="ring">Orange ring</option></select></div><p style={{ fontSize: 11, color: "var(--muted)", lineHeight: 1.5 }}>Business metadata and contributor coordinates remain in the canonical business record.</p></div>}
    <div className="inspector-section"><button className="danger-btn small" onClick={onDelete}><Trash2 size={14} />Delete layer</button></div>
  </div>;
}
function App() {
  const [projects, setProjects] = useState<Project[]>([]); const [isAdmin, setIsAdmin] = useState(false); const [sessionUser, setSessionUser] = useState<{ id: string; email?: string; name?: string } | null>(null); const [projectKey, setProjectKey] = useState<string | null>(new URLSearchParams(window.location.search).get("project"));
  const [detail, setDetail] = useState<ProjectDetail | null>(null); const [assets, setAssets] = useState<Asset[]>([]); const [versions, setVersions] = useState<Version[]>([]); const [publishedVersionId, setPublishedVersionId] = useState<string | null>(null);
  const [document, setDocument] = useState<LayerDocument | null>(null); const [selectedId, setSelectedId] = useState<string | null>(null); const [tool, setTool] = useState<Tool>("select"); const [interactionMode, setInteractionMode] = useState<"pan" | "edit">("pan"); const [mobileSheet, setMobileSheet] = useState<MobileSheet>(null); const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true); const [error, setError] = useState<string | null>(null); const [notice, setNotice] = useState<{ type: "info" | "success" | "error" | "conflict"; text: string } | null>(null); const [offline, setOffline] = useState(!navigator.onLine); const [dirty, setDirty] = useState(false); const [saving, setSaving] = useState(false); const [revision, setRevision] = useState(0); const [historyPast, setHistoryPast] = useState<LayerDocument[]>([]); const [historyFuture, setHistoryFuture] = useState<LayerDocument[]>([]); const [zoom, setZoom] = useState(14); const clientId = useRef(crypto.randomUUID()); const initialRef = useRef(true); const documentRef = useRef<LayerDocument | null>(null); const revisionRef = useRef(0); const savingRef = useRef(false); const editGenerationRef = useRef(0);
  const [mapConsent, setMapConsent] = useState(() => window.localStorage.getItem("splitin:map-tiles-consent") === "granted");
  const [recoveryRecord, setRecoveryRecord] = useState<Awaited<ReturnType<typeof readRecovery>>>(null);
  const [serverRevision, setServerRevision] = useState<number | null>(null);
  const project = projects.find((item) => item.mapKey === projectKey) ?? null;
  const ownerIdRef = useRef<string | null>(null); const leaseEligibleRef = useRef(false);
  documentRef.current = document;
  revisionRef.current = revision;
  ownerIdRef.current = sessionUser?.id ?? null;

  useEffect(() => { const online = () => setOffline(false), offlineEvent = () => setOffline(true); window.addEventListener("online", online); window.addEventListener("offline", offlineEvent); return () => { window.removeEventListener("online", online); window.removeEventListener("offline", offlineEvent); }; }, []);
  useEffect(() => { studioApi.session().then((session) => { if (!session.authenticated) throw new Error("Your session is not signed in."); setSessionUser(session.user ?? null); return studioApi.projects(); }).then((response) => { setProjects(response.projects); setIsAdmin(response.isAdmin); setProjectKey((current) => current && response.projects.some((item) => item.mapKey === current) ? current : response.projects[0]?.mapKey ?? null); }).catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load Map Studio projects.")).finally(() => setLoading(false)); }, []);
  const markLeaseLost = useCallback(() => {
    setDetail((current) => current ? { ...current, canEdit: false } : current);
  }, []);
  const reacquireLease = useCallback(async () => {
    if (!projectKey || !leaseEligibleRef.current) return;
    try {
      await studioApi.lease(projectKey, clientId.current);
      setDetail((current) => current?.project.mapKey === projectKey ? { ...current, canEdit: true } : current);
    } catch {
      markLeaseLost();
    }
  }, [markLeaseLost, projectKey]);
  const loadProject = useCallback(async (key: string) => {
    setLoading(true);
    setError(null);
    setNotice(null);
    setRecoveryRecord(null);
    setServerRevision(null);
    try {
      const [nextDetail, nextAssets, history] = await Promise.all([studioApi.project(key), studioApi.assets(key), studioApi.versions(key)]);
      const nextDocument = validateLayerDocument(nextDetail.draft.document);
      const nextRevision = nextDetail.draft.revision;
      leaseEligibleRef.current = nextDetail.canEdit;
      setDetail({ ...nextDetail, canEdit: false });
      setDocument(nextDocument);
      setRevision(nextRevision);
      revisionRef.current = nextRevision;
      setAssets(nextAssets.assets);
      setVersions(history.versions);
      setPublishedVersionId(history.publishedVersionId);
      setHistoryPast([]);
      setHistoryFuture([]);
      setDirty(false);
      initialRef.current = true;
      const ownerId = ownerIdRef.current;
      const recovery = ownerId ? await readRecovery(ownerId, key).catch(() => null) : null;
      if (recovery && ownerId) {
        if (JSON.stringify(validateLayerDocument(recovery.document)) === JSON.stringify(nextDocument)) {
          await clearRecovery(ownerId, key).catch(() => undefined);
        } else {
          setRecoveryRecord(recovery);
          setNotice({ type: "info", text: recovery.revision === nextRevision
            ? "A local copy has unsaved edits."
            : `The server draft is revision ${nextRevision}. Download your local edits to keep a copy.` });
        }
      }
      if (nextDetail.canEdit) {
        try {
          await studioApi.lease(key, clientId.current);
          setDetail((current) => current?.project.mapKey === key ? { ...current, canEdit: true } : current);
        } catch { markLeaseLost(); }
      }
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Could not open this map.");
    } finally {
      setLoading(false);
    }
  }, [markLeaseLost]);
  useEffect(() => { if (sessionUser && projectKey) void loadProject(projectKey); }, [sessionUser, projectKey, loadProject]);
  useEffect(() => {
    if (!projectKey) return;
    const activeClientId = clientId.current;
    const release = () => { void studioApi.releaseLease(projectKey, activeClientId).catch(() => undefined); };
    const retry = () => { void reacquireLease(); };
    const timer = window.setInterval(retry, 30_000);
    window.addEventListener("online", retry);
    window.addEventListener("pagehide", release);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
      window.removeEventListener("pagehide", release);
      release();
    };
  }, [projectKey, reacquireLease]);
  const mutate = useCallback((next: LayerDocument) => { if (!detail?.canEdit) { setNotice({ type: "info", text: "This map is read-only while another editor holds the lease." }); return; } editGenerationRef.current += 1; setDocument((current) => { if (!current) return next; setHistoryPast((past) => [...past.slice(-39), cloneDocument(current)]); setHistoryFuture([]); return next; }); setDirty(true); }, [detail?.canEdit]);
  const patchLayer = useCallback((patch: Partial<StudioLayer>) => { if (!document || !selectedId) return; mutate(updateLayer(document, selectedId, patch)); }, [document, selectedId, mutate]);
  const selectedLayer = document?.layers.find((layer) => layer.id === selectedId) ?? null;
  const addLayer = (layer: StudioLayer) => { if (!document || !detail?.canEdit) return; mutate({ ...document, layers: [...document.layers, layer] }); setSelectedId(layer.id); setTool("select"); };
  const addAnnotation = (coordinate: [number, number]) => { addLayer({ id: newLayerId("annotation"), kind: "annotation", name: "New annotation", text: "New annotation", position: coordinate, visible: true, opacity: 1, minZoom: 0, maxZoom: 24 }); };
  const addGeometry = (geometry: Geometry) => { addLayer({ id: newLayerId("geometry"), kind: "geometry", name: `${geometry.type} shape`, geometry, visible: true, opacity: .75, minZoom: 0, maxZoom: 24 }); };
  const moveLayerPosition = (id: string, position: [number, number]) => { if (!document || !detail?.canEdit) return; const layer = document.layers.find((item) => item.id === id); if (!layer || (layer.kind !== "annotation" && layer.kind !== "artwork")) return; mutate(updateLayer(document, id, { position })); };
  const undo = () => { const previous = historyPast.at(-1); if (!document || !previous) return; editGenerationRef.current += 1; setHistoryPast((past) => past.slice(0, -1)); setHistoryFuture((future) => [cloneDocument(document), ...future]); setDocument(previous); setDirty(true); };
  const redo = () => { const next = historyFuture[0]; if (!document || !next) return; editGenerationRef.current += 1; setHistoryFuture((future) => future.slice(1)); setHistoryPast((past) => [...past, cloneDocument(document)]); setDocument(next); setDirty(true); };
  const save = useCallback(async () => {
    if (!projectKey || document?.mapKey !== projectKey || !dirty || offline || !detail?.canEdit || serverRevision !== null || savingRef.current) return;
    const snapshot = validateLayerDocument(cloneDocument(document));
    const snapshotGeneration = editGenerationRef.current;
    const snapshotRevision = revision;
    const ownerId = ownerIdRef.current;
    savingRef.current = true;
    setSaving(true);
    try {
      if (ownerId) await saveRecovery({ ownerId, mapKey: projectKey, document: snapshot, revision: snapshotRevision, savedAt: new Date().toISOString() }).catch(() => undefined);
      let response;
      try {
        response = await studioApi.saveDraft(projectKey, snapshot, snapshotRevision, clientId.current);
      } catch (reason) {
        const ambiguous = !(reason instanceof StudioApiError) || reason.status >= 500 || reason.status === 409;
        if (!ambiguous) throw reason;
        const current = await studioApi.project(projectKey).catch(() => null);
        if (!current || current.draft.revision <= snapshotRevision) {
          if (reason instanceof StudioApiError && reason.status === 409) markLeaseLost();
          throw reason;
        }
        const authoritative = validateLayerDocument(current.draft.document);
        if (JSON.stringify(authoritative) !== JSON.stringify(snapshot)) {
          setServerRevision(current.draft.revision);
          setNotice(null);
          return;
        }
        response = { revision: current.draft.revision, document: authoritative };
      }
      const serverDocument = validateLayerDocument(response.document);
      const stillCurrent = revisionRef.current === snapshotRevision && editGenerationRef.current === snapshotGeneration;
      revisionRef.current = response.revision;
      setRevision(response.revision);
      if (stillCurrent) {
        setDocument(serverDocument);
        documentRef.current = serverDocument;
        setDirty(false);
        if (ownerId) await clearRecovery(ownerId, projectKey).catch(() => undefined);
        setNotice({ type: "success", text: "Draft saved" });
      } else {
        setNotice({ type: "info", text: "Newer edits kept locally; saving them next." });
      }
    } catch (reason) {
      setNotice({ type: "error", text: reason instanceof StudioApiError && reason.status === 409
        ? "Editing access changed. Try to regain the lease before saving."
        : "The save could not be confirmed. Your edits are still open." });
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }, [projectKey, document, dirty, offline, detail?.canEdit, serverRevision, revision, markLeaseLost]);
  useEffect(() => {
    if (!dirty || !projectKey || document?.mapKey !== projectKey || !ownerIdRef.current) return;
    void saveRecovery({ ownerId: ownerIdRef.current, mapKey: projectKey, document, revision, savedAt: new Date().toISOString() }).catch(() => undefined);
  }, [dirty, document, projectKey, revision]);
  useEffect(() => {
    if (!dirty || initialRef.current) { initialRef.current = false; return; }
    const timer = window.setTimeout(() => { void save(); }, 2000);
    return () => window.clearTimeout(timer);
  }, [document, dirty, save]);
  const publish = async () => { if (!projectKey || !document || dirty || !detail?.canEdit) return; try { const response = await studioApi.publish(projectKey, revision, clientId.current); setPublishedVersionId(response.versionId); const history = await studioApi.versions(projectKey); setVersions(history.versions); setNotice({ type: "success", text: "Version published." }); } catch (reason) { setNotice({ type: "error", text: reason instanceof Error ? reason.message : "Publish failed." }); } };
  const rollback = async (version: Version) => { if (!projectKey) return; try { await studioApi.rollback(projectKey, version.id, clientId.current); await loadProject(projectKey); setNotice({ type: "success", text: "A new draft was restored from history." }); } catch (reason) { setNotice({ type: "error", text: reason instanceof Error ? reason.message : "Rollback failed." }); } };
  const upload = async (event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (!file || !projectKey) return; if (file.size > 5 * 1024 * 1024) { setNotice({ type: "error", text: "Images must be 5 MB or smaller." }); return; } const reader = new FileReader(); reader.onload = async () => { try { const dataBase64 = String(reader.result).split(",")[1] ?? ""; const response = await studioApi.uploadAsset(projectKey, { name: file.name, altText: file.name.replace(/\.[^.]+$/, ""), rights: "User supplied asset", mimeType: file.type, dataBase64 }); setAssets((current) => [...current, response.asset]); setNotice({ type: "success", text: "Asset uploaded to the private library." }); } catch (reason) { setNotice({ type: "error", text: reason instanceof Error ? reason.message : "Upload failed." }); } }; reader.readAsDataURL(file); event.target.value = ""; };
  const deleteAsset = async (asset: Asset) => { if (!projectKey) return; try { await studioApi.deleteAsset(projectKey, asset.id); setAssets((current) => current.filter((item) => item.id !== asset.id)); setNotice({ type: "success", text: "Asset removed from the private library." }); } catch (reason) { if (reason instanceof StudioApiError && reason.status === 409) setNotice({ type: "conflict", text: "This asset is still referenced by a layer. Remove that artwork first." }); else setNotice({ type: "error", text: reason instanceof Error ? reason.message : "Asset could not be removed." }); } };
  const importFile = (event: React.ChangeEvent<HTMLInputElement>) => { const file = event.target.files?.[0]; if (!file || !document) return; const reader = new FileReader(); reader.onload = () => { try { const raw = String(reader.result); const isCsv = file.name.toLowerCase().endsWith(".csv"); if (isCsv && raw.includes('"')) throw new Error("CSV imports accept simple unquoted fields; use GeoJSON for quoted labels."); const parsed = isCsv ? csvRows(raw) : JSON.parse(raw); if (parsed.type === "FeatureCollection") { const imported = parsed.features.filter((feature: { geometry?: unknown }) => feature.geometry).map((feature: { geometry: Geometry }, index: number) => ({ id: newLayerId("geometry"), kind: "geometry" as const, name: `Imported shape ${index + 1}`, geometry: feature.geometry, visible: true, opacity: .75, minZoom: 0, maxZoom: 24 })); if (!imported.length) throw new Error("No supported geometries found."); mutate({ ...document, layers: [...document.layers, ...imported] }); setNotice({ type: "success", text: `${imported.length} GeoJSON shape${imported.length === 1 ? "" : "s"} imported.` }); } else if (Array.isArray(parsed)) { const imported = parsed.map((row: { lng?: number; lon?: number; longitude?: number; latitude?: number; lat?: number; name?: string }, index) => ({ id: newLayerId("geometry"), kind: "geometry" as const, name: row.name || `Imported point ${index + 1}`, geometry: { type: "Point" as const, coordinates: [Number(row.lng ?? row.lon ?? row.longitude), Number(row.lat ?? row.latitude)] as [number, number] }, visible: true, opacity: .75, minZoom: 0, maxZoom: 24 })).filter((layer) => Number.isFinite(layer.geometry.coordinates[0]) && Number.isFinite(layer.geometry.coordinates[1])); if (!imported.length) throw new Error("CSV needs lng/lon/longitude and lat/latitude columns."); mutate({ ...document, layers: [...document.layers, ...imported] }); setNotice({ type: "success", text: `${imported.length} point${imported.length === 1 ? "" : "s"} imported as geometry.` }); } else throw new Error("Use CSV or GeoJSON FeatureCollection."); } catch (reason) { setNotice({ type: "error", text: reason instanceof Error ? reason.message : "Import failed." }); } }; reader.readAsText(file); event.target.value = ""; };
  const addBusiness = (business: Business) => { if (!document) return; if (document.layers.some((layer) => layer.kind === "business" && layer.businessId === business.id)) { setNotice({ type: "info", text: "That business is already on the map." }); return; } addLayer({ id: newLayerId("business"), kind: "business", name: business.name, businessId: business.id, highlight: "none", visible: true, opacity: 1, minZoom: 0, maxZoom: 24 }); };
  const chooseTool = (next: Tool) => { setTool(next); if (next !== "select") setInteractionMode("edit"); };
  const restoreRecovery = () => { if (!recoveryRecord || recoveryRecord.revision !== revision || !detail?.canEdit || !document) return; editGenerationRef.current += 1; setHistoryPast((past) => [...past, cloneDocument(document)]); setDocument(validateLayerDocument(recoveryRecord.document)); setDirty(true); setRecoveryRecord(null); setNotice({ type: "success", text: "Local recovery restored. Save to compare it with the current server revision." }); };
  const downloadRecovery = (localDocument: LayerDocument, baseRevision: number) => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(localDocument, null, 2)], { type: "application/json" }));
    const link = window.document.createElement("a");
    link.href = url;
    link.download = `${localDocument.mapKey}-draft-${baseRevision}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const placeArtwork = (asset: Asset) => { if (!project || !document || !detail?.canEdit) return; const scale = Math.min(1, 320 / Math.max(asset.width, asset.height)); addLayer({ id: newLayerId("artwork"), kind: "artwork", name: asset.name, assetId: asset.id, position: [project.center[0], project.center[1]], width: Math.max(1, Math.round(asset.width * scale)), height: Math.max(1, Math.round(asset.height * scale)), rotation: 0, visible: true, opacity: 1, minZoom: 0, maxZoom: 24 }); };
  const logout = async () => { try { await studioApi.logout(); } finally { if (ownerIdRef.current) await clearAllRecovery(ownerIdRef.current).catch(() => undefined); window.location.assign(loginHref()); } };
  const filteredBusinesses = useMemo(() => detail?.businesses.filter((business) => `${business.name} ${business.category ?? ""}`.toLowerCase().includes(search.toLowerCase())).slice(0, 12) ?? [], [detail?.businesses, search]);

  if (loading && !document) return <div className="studio-shell"><div className="topbar"><div className="brand"><span className="brand-mark">S</span><span className="brand-title">Map Studio</span></div></div><div className="map-empty" style={{ position: "fixed" }}><strong>Loading your maps…</strong><p>Checking your SplitIn session and project access.</p></div></div>;
  if (error && !projects.length) return <div className="studio-shell"><div className="topbar"><div className="brand"><span className="brand-mark">S</span><span className="brand-title">Map Studio</span></div></div><div style={{ maxWidth: 440, margin: "15vh auto", padding: 24, textAlign: "center" }}><div className="eyebrow">Map Studio</div><h1 style={{ fontSize: 27, letterSpacing: "-.04em" }}>Your editor session is unavailable</h1><p style={{ color: "var(--muted)", lineHeight: 1.6 }}>{error}</p><a className="primary-btn" href={loginHref()} style={{ textDecoration: "none" }}>Sign in to continue</a></div></div>;
  if (!document || !project) return <div className="studio-shell"><div className="topbar"><div className="brand"><span className="brand-mark">S</span><span className="brand-title">Map Studio</span></div></div><div style={{ maxWidth: 520, margin: "15vh auto", padding: 24, textAlign: "center" }}><h1 style={{ fontSize: 27, letterSpacing: "-.04em" }}>No map projects yet</h1><p style={{ color: "var(--muted)", lineHeight: 1.6 }}>Map Studio opens projects assigned to your SplitIn account. Ask an administrator to add you to a pilot map.</p></div></div>;
  return <div className="studio-shell">
    <header className="topbar"><div className="brand"><span className="brand-mark">S</span><span className="brand-title">Map Studio</span></div><div className="crumb"><span>/</span><strong>{project.title}</strong><span>·</span><span>{project.city}</span></div><div className="top-actions"><button className="text-btn" onClick={() => setMobileSheet("projects")}><Menu size={16} />Projects</button><button className="icon-btn" onClick={undo} aria-label="Undo" disabled={!historyPast.length}><Undo2 size={17} /></button><button className="icon-btn" onClick={redo} aria-label="Redo" disabled={!historyFuture.length}><Redo2 size={17} /></button><button className="ghost-btn" onClick={() => void save()} disabled={!dirty || saving || offline || !detail?.canEdit || serverRevision !== null}><Save size={15} />{saving ? "Saving…" : "Save"}</button><button className="primary-btn" onClick={() => void publish()} disabled={dirty || !detail?.canEdit || saving}><Upload size={15} />Publish</button><button className="text-btn" onClick={() => void logout()} title={sessionUser?.email ?? "Sign out"}><LogOut size={15} />Sign out</button></div></header>
    {offline && <div role="status" aria-live="polite" className="status-banner info" style={{ position: "absolute", top: 72, left: "50%", transform: "translateX(-50%)", zIndex: 20, margin: 0 }}>Offline · edits are held locally until you reconnect.</div>}
    {detail && !detail.canEdit && leaseEligibleRef.current && <div className="status-banner info" role="status">Editing is currently held by another session. <button className="ghost-btn small" onClick={() => void reacquireLease()}>Retry editing</button></div>}
    {serverRevision !== null && document && projectKey && <div className="status-banner conflict" role="status">The server has revision {serverRevision}. Your local edits are still open. <button className="ghost-btn small" onClick={() => downloadRecovery(document, revision)}>Download local edits</button><button className="ghost-btn small" onClick={() => void loadProject(projectKey)}>Open latest draft</button></div>}
    {notice && <div role="status" aria-live="polite" className={`status-banner ${notice.type}`} style={{ position: "absolute", top: 83, left: "50%", transform: "translateX(-50%)", zIndex: 20, margin: 0, boxShadow: "0 5px 14px #3b241b20", display: "flex", alignItems: "center", gap: 8 }}><span>{notice.text}</span>{recoveryRecord && recoveryRecord.revision === revision && detail?.canEdit && <button className="ghost-btn small" onClick={restoreRecovery}>Restore local copy</button>}{recoveryRecord && <button className="ghost-btn small" onClick={() => downloadRecovery(recoveryRecord.document, recoveryRecord.revision)}>Download local copy</button>}<button className="icon-btn small" onClick={() => { setNotice(null); setRecoveryRecord(null); }} aria-label="Dismiss"><X size={14} /></button></div>}
    <main className="workspace"><aside className="sidebar"><div className="sidebar-header"><div><div className="eyebrow">Workspace</div><h2 className="section-title">Projects</h2></div></div><div className="project-list">{projects.map((item) => <button key={item.mapKey} className={`project-card ${item.mapKey === project.mapKey ? "active" : ""}`} disabled={saving} onClick={() => setProjectKey(item.mapKey)}><span className="project-dot">{item.city.slice(0, 1)}</span><span className="project-copy"><span className="project-name">{item.title}</span><span className="project-city">{item.city} · {item.mapKey}</span></span></button>)}</div><div className="side-foot">Drafts are private to your workspace. Publish only after checking mobile and desktop presentation.</div></aside>
      <section className="canvas-wrap"><div className="canvas-toolbar"><div className="map-chip"><MapPin size={15} color="var(--orange)" /><strong>{project.title}</strong><span style={{ color: "var(--muted)" }}>Draft</span></div><div className="map-chip"><span className={`sync-status ${offline ? "offline" : ""}`}>{offline ? "Offline" : dirty ? "Unsaved changes" : "All changes saved"}</span></div></div><RealMap document={document} project={project} businesses={detail?.businesses ?? []} assets={assets} selectedId={selectedId} tool={tool} editable={Boolean(detail?.canEdit) && interactionMode === "edit"} onSelect={setSelectedId} onMove={moveLayerPosition} onGeometryFinished={addGeometry} onAnnotation={addAnnotation} zoom={zoom} consentGranted={mapConsent} onRequestConsent={() => { window.localStorage.setItem("splitin:map-tiles-consent", "granted"); setMapConsent(true); }} />
        <div className="canvas-tools"><button className={interactionMode === "pan" ? "active" : ""} onClick={() => { setInteractionMode("pan"); setTool("select"); }} aria-label="Pan map"><Move size={18} /></button><button className={interactionMode === "edit" && tool === "select" ? "active" : ""} onClick={() => { setInteractionMode("edit"); setTool("select"); }} aria-label="Edit layers"><MousePointer2 size={18} /></button><button className={tool === "annotation" ? "active" : ""} onClick={() => chooseTool("annotation")} aria-label="Add annotation"><Pencil size={18} /></button><button className={tool === "point" ? "active" : ""} onClick={() => chooseTool("point")} aria-label="Draw point"><Circle size={18} /></button><button className={tool === "line" ? "active" : ""} onClick={() => chooseTool("line")} aria-label="Draw line"><Minus size={18} /></button><button className={tool === "polygon" ? "active" : ""} onClick={() => chooseTool("polygon")} aria-label="Draw polygon"><Shapes size={18} /></button><button onClick={() => setZoom((current) => Math.min(22, current + 1))} aria-label="Zoom in"><ZoomIn size={18} /></button><button onClick={() => setZoom((current) => Math.max(1, current - 1))} aria-label="Zoom out"><ZoomOut size={18} /></button></div>
        <div className="mobile-bottom"><button className={mobileSheet === "projects" ? "active" : ""} onClick={() => setMobileSheet(mobileSheet === "projects" ? null : "projects")}><Menu size={18} />Projects</button><button className={mobileSheet === "layers" ? "active" : ""} onClick={() => setMobileSheet(mobileSheet === "layers" ? null : "layers")}><Layers3 size={18} />Layers</button><button className={mobileSheet === "assets" ? "active" : ""} onClick={() => setMobileSheet(mobileSheet === "assets" ? null : "assets")}><Image size={18} />Assets</button><button className={mobileSheet === "properties" ? "active" : ""} onClick={() => setMobileSheet(mobileSheet === "properties" ? null : "properties")}><Settings2 size={18} />Details</button></div>
        {mobileSheet && <div className="mobile-sheet"><span className="sheet-grab" /><div className="mobile-sheet-head"><strong>{mobileSheet[0].toUpperCase() + mobileSheet.slice(1)}</strong><button className="icon-btn" onClick={() => setMobileSheet(null)} aria-label="Close sheet"><X size={17} /></button></div><div className="mobile-sheet-body">{mobileSheet === "projects" && projects.map((item) => <button key={item.mapKey} className={`project-card ${item.mapKey === project.mapKey ? "active" : ""}`} disabled={saving} onClick={() => { setProjectKey(item.mapKey); setMobileSheet(null); }}><span className="project-dot">{item.city.slice(0, 1)}</span><span className="project-copy"><span className="project-name">{item.title}</span><span className="project-city">{item.city}</span></span></button>)}{mobileSheet === "layers" && <LayerList document={document} selectedId={selectedId} onSelect={setSelectedId} onToggle={(id) => mutate(updateLayer(document, id, { visible: !document.layers.find((layer) => layer.id === id)?.visible }))} onMove={(id, direction) => mutate(moveLayer(document, id, direction))} onDuplicate={(id) => mutate(duplicateLayer(document, id))} onDelete={(id) => mutate(removeLayer(document, id))} />}{mobileSheet === "properties" && <Properties layer={selectedLayer} assets={assets} onChange={patchLayer} onDelete={() => selectedId && mutate(removeLayer(document, selectedId))} />}{mobileSheet === "assets" && <AssetLibrary assets={assets} projectKey={project.mapKey} onUpload={upload} onImport={importFile} onPlaceAsset={placeArtwork} onDeleteAsset={deleteAsset} />}</div></div>}
      </section>
      <aside className="inspector"><div className="inspector-header"><div><div className="eyebrow">Map controls</div><h2 className="section-title">Layers</h2></div></div><LayerList document={document} selectedId={selectedId} onSelect={setSelectedId} onToggle={(id) => mutate(updateLayer(document, id, { visible: !document.layers.find((layer) => layer.id === id)?.visible }))} onMove={(id, direction) => mutate(moveLayer(document, id, direction))} onDuplicate={(id) => mutate(duplicateLayer(document, id))} onDelete={(id) => mutate(removeLayer(document, id))} /><div className="inspector-section" style={{ padding: "17px 20px" }}><div className="eyebrow">Add a business</div><div className="field" style={{ marginBottom: 6 }}><div style={{ position: "relative" }}><Search size={14} style={{ position: "absolute", left: 10, top: 11, color: "#a28d80" }} /><input style={{ paddingLeft: 31, width: "100%" }} placeholder="Search assigned businesses" value={search} onChange={(event) => setSearch(event.target.value)} /></div></div>{search && <div>{filteredBusinesses.map((business) => <button key={business.id} className="project-card" style={{ width: "100%", padding: "8px 4px" }} onClick={() => addBusiness(business)}><span className="project-dot"><MapPin size={13} /></span><span className="project-copy"><span className="project-name">{business.name}</span><span className="project-city">{business.category ?? "Business"}</span></span><Plus size={14} /></button>)}</div>}</div><Properties layer={selectedLayer} assets={assets} onChange={patchLayer} onDelete={() => selectedId && mutate(removeLayer(document, selectedId))} /><AssetLibrary assets={assets} projectKey={project.mapKey} onUpload={upload} onImport={importFile} onPlaceAsset={placeArtwork} onDeleteAsset={deleteAsset} /><div className="inspector-section" style={{ padding: "17px 20px" }}><div className="eyebrow">Theme</div><div className="palette"><button aria-label="Original theme" className={document.theme === "original" ? "active" : ""} style={{ background: "#d9e3dc" }} onClick={() => mutate({ ...document, theme: "original" })} /><button aria-label="Paper theme" className={document.theme === "paper" ? "active" : ""} style={{ background: "#eadfcf" }} onClick={() => mutate({ ...document, theme: "paper" })} /><button aria-label="Sage theme" className={document.theme === "sage" ? "active" : ""} style={{ background: "#d5e1d9" }} onClick={() => mutate({ ...document, theme: "sage" })} /></div></div><div className="inspector-section" style={{ padding: "17px 20px" }}><div className="eyebrow">History</div><button className="text-btn" onClick={() => setMobileSheet("properties")}><History size={14} />{versions.length} published versions</button>{versions.slice(0, 3).map((version) => <div key={version.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "6px 0", fontSize: 11, color: "var(--muted)" }}><span>{new Date(version.createdAt).toLocaleDateString()}</span><button className="text-btn small" onClick={() => void rollback(version)}>Restore</button></div>)}</div><div className="side-foot">{isAdmin ? "Administrator access" : detail?.canEdit ? "Editor access" : "Read-only access"} · Revision {revision}</div></aside>
    </main>
  </div>;
}

function AssetLibrary({ assets, projectKey, onUpload, onImport, onPlaceAsset, onDeleteAsset }: { assets: Asset[]; projectKey: string; onUpload: (event: React.ChangeEvent<HTMLInputElement>) => void; onImport: (event: React.ChangeEvent<HTMLInputElement>) => void; onPlaceAsset: (asset: Asset) => void; onDeleteAsset: (asset: Asset) => void; }) {
  return <div className="inspector-section" style={{ padding: "17px 20px" }}><div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}><div><div className="eyebrow">Private assets</div><h3 style={{ margin: "5px 0 0", fontSize: 14 }}>Asset library</h3></div><label className="icon-btn" aria-label="Upload asset"><Upload size={16} /><input type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" hidden onChange={onUpload} /></label></div>{assets.length ? assets.map((asset) => <div className="asset-card" key={asset.id}><span className="asset-thumb">{asset.url ? <img src={asset.url} alt="" /> : <Image size={17} />}</span><span style={{ minWidth: 0 }}><p>{asset.name}</p><small>{asset.width} × {asset.height}</small></span><span style={{ display: "flex", alignItems: "center", gap: 6 }}><button className="text-btn small" onClick={() => onPlaceAsset(asset)}>Place</button><button className="icon-btn small" aria-label={`Delete ${asset.name}`} onClick={() => void onDeleteAsset(asset)}><Trash2 size={14} /></button><span className="eyebrow">Ready</span></span></div>) : <p style={{ color: "var(--muted)", fontSize: 11, lineHeight: 1.5 }}>No assets uploaded for this project.</p>}<div className="toolbar-row" style={{ marginTop: 10 }}><label className="text-btn small"><FileUp size={13} />Import CSV/GeoJSON<input type="file" accept="text/csv,application/json,.csv,.geojson,.json" hidden onChange={onImport} /></label><span style={{ color: "#a28d80", fontSize: 10 }}>5 MB max</span></div><span style={{ display: "none" }}>{projectKey}</span></div>;
}

createRoot(document.getElementById("root")!).render(<React.StrictMode><App /></React.StrictMode>);
