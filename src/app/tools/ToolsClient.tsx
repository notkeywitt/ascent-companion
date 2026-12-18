"use client";

import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState } from "react";

import { useAccess } from "@/components/AccessProvider";
import { LopezMap } from "@/components/LopezMap";
import { ToolsTabs, toolsTitle } from "@/components/ToolsTabs";
import { ListDetailTemplate } from "@/components/templates";
import { Banner, Button, Checkbox, Dialog, Loading, inputCls, Select } from "@/components/ui";
import type { MapJob } from "@/lib/lopezMap";
import { putTrailer } from "./ToolLinks";
import { BatchCard } from "./BatchCard";
import { drainQueue, enqueue, newId } from "./batchQueue";
import { blankFields } from "@/lib/toolBatchRules";
import { haversineKm, isShopLabel, nearestSite } from "@/lib/nearestSite";
import { setUrlParam } from "@/lib/urlParam";
import { EditToolCard } from "./EditToolCard";
import { NewToolDialog, RelocateDialog } from "./ScanDialogs";
import {
  FIELD_WORDS,
  QrScanner,
  ToolPhoto,
  blankTool,
  conditionClass,
  downscaleToDataUrl,
  nextToolId,
  ocrSerialFromFile,
  readCachedBootstrap,
  toolIdFromQr,
  writeCachedBootstrap,
  type Bootstrap,
  type EditableKey,
  type Project,
  type Tool,
} from "./toolsShared";

// The tool camera (a new sticker from Scan tool): full screen and needs jsQR, so it loads on the tap.
const BatchAdd = dynamic(() => import("./BatchAdd").then((m) => m.BatchAdd), {
  ssr: false,
  loading: () => <Loading label="Starting camera…" />,
});

export function ToolsClient() {
  // Field and lead see no Claude batch tools; field cannot delete a tool.
  const { role } = useAccess();
  const crew = role === "field" || role === "lead";
  const canDelete = role !== "field";
  const [tools, setTools] = useState<Tool[]>([]);
  const [projects, setProjects] = useState<Project[]>([]);
  const [conditionOpts, setConditionOpts] = useState<string[]>([]);
  const [toolGroupOpts, setToolGroupOpts] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false); // cached list shown, fresh read in flight
  const [loadErr, setLoadErr] = useState("");

  // ---- Inventory list: search / filter / edit --------------------------------
  const [q, setQ] = useState("");
  const [conditionFilter, setConditionFilter] = useState("All");
  const [jobFilter, setJobFilter] = useState("All");

  const [editing, setEditing] = useState<Tool | null>(null);
  // Tool id → the trailer it rides in (companion data, /api/tools/trailer).
  const [loads, setLoads] = useState<Record<string, string>>({});
  useEffect(() => {
    fetch("/api/tools/trailer")
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => j?.loads && setLoads(j.loads))
      .catch(() => {
        /* no trailer loads shown; the list still works */
      });
  }, []);
  const [form, setForm] = useState<Tool | null>(null);
  const [newPhoto, setNewPhoto] = useState<string>(""); // downscaled data URL, if replacing
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState("");
  const serialFileRef = useRef<HTMLInputElement>(null);
  const [serialOcrBusy, setSerialOcrBusy] = useState(false);
  const [serialOcrMsg, setSerialOcrMsg] = useState("");

  // ---- Scan → relocate flow (the former Tool Tracker page) --------------------
  const [scanning, setScanning] = useState(false); // camera overlay open
  const [scanErr, setScanErr] = useState("");
  const [scanTool, setScanTool] = useState<Tool | null>(null); // relocate target
  const [scanProjectId, setScanProjectId] = useState("");
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [geoMsg, setGeoMsg] = useState("");
  const [relocating, setRelocating] = useState(false);
  const [relocErr, setRelocErr] = useState("");
  const [relocDone, setRelocDone] = useState<{ tool: Tool; locationLabel: string } | null>(null);
  // Home's "Scan tool" button scans first, then lands here with ?scan=<code>:
  // run the same scan → relocate (or New tool) flow once the list is in.
  const scanHandled = useRef(false);
  useEffect(() => {
    if (loading || scanHandled.current) return;
    scanHandled.current = true;
    const code = new URLSearchParams(window.location.search).get("scan");
    if (!code) return;
    setUrlParam("scan", "");
    resetScanState();
    onScan(code);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loading]);

  // ---- New tool (scanned a QR that isn't in the inventory yet, or "Add tool") --
  const [newForm, setNewForm] = useState<Tool | null>(null); // creation form (id + fields)
  const [newManual, setNewManual] = useState(false); // opened by "Add tool", not a scan
  const [newTrailerId, setNewTrailerId] = useState(""); // "In Trailer?" pick; "" = no
  const [createPhoto, setCreatePhoto] = useState(""); // downscaled data URL, if added
  const [creating, setCreating] = useState(false);
  const [createErr, setCreateErr] = useState("");
  const [createDone, setCreateDone] = useState<{ tool: Tool; warn?: string; fill?: string[] } | null>(null);
  const createSerialRef = useRef<HTMLInputElement>(null);
  const [createSerialBusy, setCreateSerialBusy] = useState(false);
  const [createSerialMsg, setCreateSerialMsg] = useState("");
  const createSerialShot = useRef<Blob | null>(null); // the serial picture, kept for Claude

  // ---- The tool camera: a new sticker → photos, details filled in by Claude ----
  const [batchStart, setBatchStart] = useState(""); // the sticker; "" = camera closed
  const [batchKey, setBatchKey] = useState(0); // bumps to reload "Waiting for Claude"
  const [batchDone, setBatchDone] = useState("");
  const knownIds = useMemo(() => new Set(tools.map((t) => t.id.toLowerCase())), [tools]);
  const toolNames = useMemo(() => Object.fromEntries(tools.map((t) => [t.id.toLowerCase(), t.name])), [tools]);
  // "Ask Claude to update": pick listed tools; Claude re-reads their photos.
  const [picking, setPicking] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [askBusy, setAskBusy] = useState(false);
  const [askMsg, setAskMsg] = useState<{ text: string; tone: "success" | "error" } | null>(null);
  async function askClaude(toolIds: string[]) {
    if (!toolIds.length) return;
    setAskBusy(true);
    setAskMsg(null);
    try {
      const res = await fetch("/api/tools/batch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "update", toolIds }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) throw new Error(json.error || "Could not queue the tools.");
      const n = Number(json.queued ?? 0);
      const skipped = toolIds.length - n;
      setAskMsg({
        tone: "success",
        text:
          `${n} tool${n === 1 ? "" : "s"} queued for Claude to update.` +
          (skipped ? ` ${skipped} already waiting.` : "") +
          " See Waiting for Claude.",
      });
      setPicking(false);
      setPicked(new Set());
      setBatchKey((k) => k + 1);
    } catch (e) {
      setAskMsg({ tone: "error", text: e instanceof Error ? e.message : "Could not queue the tools." });
    } finally {
      setAskBusy(false);
    }
  }
  // Send anything a closed tab left in the phone's upload queue.
  useEffect(() => {
    void drainQueue();
  }, []);

  // ---- Tool ID from a QR scan, inside the New tool or Edit dialog -------------
  const [idScan, setIdScan] = useState<"new" | "edit" | null>(null); // which dialog's scanner is open
  const [idScanMsg, setIdScanMsg] = useState("");

  // Stale-while-revalidate: paint the last session's inventory at once, then
  // replace it with a fresh read. A cached first paint means the spinner only
  // appears on the very first visit; after that the page is usable immediately
  // and the (slower) Apps Script read lands under it.
  useEffect(() => {
    const cached = readCachedBootstrap();
    if (cached) {
      setRefreshing(true);
      setTools(cached.tools);
      setProjects(cached.projects);
      setConditionOpts(cached.conditions ?? []);
      setToolGroupOpts(cached.toolGroups ?? []);
      setLoading(false);
    }
    (async () => {
      try {
        const res = await fetch("/api/tools");
        const json = await res.json();
        if (!res.ok || json.ok === false) {
          // Keep showing the cached inventory rather than replacing it with an
          // error the user can do nothing about.
          if (!cached) setLoadErr(json.error || "Could not load tools.");
          return;
        }
        const fresh: Bootstrap = {
          tools: json.tools ?? [],
          projects: json.projects ?? [],
          conditions: json.conditions ?? [],
          toolGroups: json.toolGroups ?? [],
        };
        setTools(fresh.tools);
        setProjects(fresh.projects);
        setConditionOpts(fresh.conditions);
        setToolGroupOpts(fresh.toolGroups);
      } catch (e) {
        if (!cached) setLoadErr(e instanceof Error ? e.message : "Could not load tools.");
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    })();
  }, []);

  // Keep that cache in step with whatever the page currently shows, so an edit, a
  // scan or a newly registered tool is what the next visit paints.
  useEffect(() => {
    if (loading || loadErr) return;
    writeCachedBootstrap({
      tools,
      projects,
      conditions: conditionOpts,
      toolGroups: toolGroupOpts,
    });
  }, [loading, loadErr, tools, projects, conditionOpts, toolGroupOpts]);

  const conditions = useMemo(() => {
    const set = new Set<string>();
    tools.forEach((t) => t.condition && set.add(t.condition));
    return Array.from(set).sort();
  }, [tools]);

  // Distinct job sites present on tools → dropdown of {id, label}, plus Unassigned.
  const jobOptions = useMemo(() => {
    const m = new Map<string, string>();
    let hasUnassigned = false;
    tools.forEach((t) => {
      if (t.location) m.set(t.location, t.locationLabel || t.location);
      else hasUnassigned = true;
    });
    const opts = Array.from(m, ([id, label]) => ({ id, label })).sort((a, b) =>
      a.label.localeCompare(b.label),
    );
    return { opts, hasUnassigned };
  }, [tools]);

  const view = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tools.filter((t) => {
      if (conditionFilter !== "All" && t.condition !== conditionFilter) return false;
      if (jobFilter !== "All") {
        if (jobFilter === "__none__" ? t.location : t.location !== jobFilter) return false;
      }
      if (!needle) return true;
      return `${t.id} ${t.name} ${t.type} ${t.toolGroup} ${t.serial} ${t.locationLabel}`
        .toLowerCase()
        .includes(needle);
    });
  }, [tools, q, conditionFilter, jobFilter]);

  // The desktop map: one dot per job site, numbered with the tools there. It
  // follows the search and condition filter but not the job filter, so every
  // site stays clickable while one is picked.
  const mapSites = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const counts = new Map<string, number>();
    let unassigned = 0;
    tools.forEach((t) => {
      if (conditionFilter !== "All" && t.condition !== conditionFilter) return;
      if (
        needle &&
        !`${t.id} ${t.name} ${t.type} ${t.toolGroup} ${t.serial} ${t.locationLabel}`
          .toLowerCase()
          .includes(needle)
      )
        return;
      if (t.location) counts.set(t.location, (counts.get(t.location) ?? 0) + 1);
      else unassigned++;
    });
    const sites: MapJob[] = Array.from(counts, ([id, count]) => {
      const p = projects.find((x) => x.id === id);
      return { id, name: p?.label || id, lat: p?.lat, lng: p?.lng, count };
    });
    return { sites, unassigned };
  }, [tools, projects, q, conditionFilter]);

  // Group the filtered tools by ToolGroup, sorted; tools within a group by name.
  const groups = useMemo(() => {
    const m = new Map<string, Tool[]>();
    view.forEach((t) => {
      const key = t.toolGroup.trim() || "No group";
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(t);
    });
    return Array.from(m, ([type, list]) => ({
      type,
      list: list.slice().sort((a, b) => a.name.localeCompare(b.name)),
    })).sort((a, b) => a.type.localeCompare(b.type));
  }, [view]);

  // Projects ordered nearest-first when we have a GPS fix, else alphabetical.
  const orderedProjects = useMemo(() => {
    if (!here) return projects;
    const withD = projects.map((p) => ({
      p,
      d: p.lat != null && p.lng != null ? haversineKm(here, { lat: p.lat, lng: p.lng }) : Infinity,
    }));
    // Distance first; among co-located projects (identical distance) put the Shop
    // ahead of its address-mates (Office / Electrical).
    withD.sort(
      (a, b) => a.d - b.d || (isShopLabel(a.p.label) ? 0 : 1) - (isShopLabel(b.p.label) ? 0 : 1),
    );
    return withD.map((x) => x.p);
  }, [projects, here]);

  // `prevId` is the id the list knows the tool by — it differs after a rename.
  function mergeTool(updated: Tool, prevId: string = updated.id) {
    setTools((list) => list.map((t) => (t.id === prevId ? updated : t)));
  }

  // A QR read into the Tool ID field of the New tool or Edit dialog. The id is set
  // even when another tool holds it; the save refuses it and says why.
  function onIdScanned(text: string) {
    const target = idScan;
    setIdScan(null);
    const id = toolIdFromQr(text);
    if (!id) {
      setIdScanMsg("That QR code didn't contain a tool id — try again.");
      return;
    }
    const self = target === "edit" ? editing?.id : undefined;
    const owner = tools.find((t) => t.id !== self && t.id.toLowerCase() === id.toLowerCase());
    if (target === "new") setNewForm((f) => (f ? { ...f, id } : f));
    else setForm((f) => (f ? { ...f, id } : f));
    setIdScanMsg(
      owner ? `“${id}” is already on ${owner.name || owner.id}. Use another sticker.` : `Read “${id}”.`,
    );
  }

  // ---- Edit modal ------------------------------------------------------------
  function openEdit(t: Tool) {
    setEditing(t);
    setForm({ ...t });
    setNewPhoto("");
    setSaveErr("");
    setSerialOcrMsg("");
    setIdScan(null);
    setIdScanMsg("");
    if (serialFileRef.current) serialFileRef.current.value = "";
  }

  // Remove the tool's row from the Tools tab. The photo stays in Drive.
  async function deleteTool() {
    if (!editing) return;
    if (!window.confirm(`Delete ${editing.name || editing.id} from the tool inventory? This cannot be undone.`)) return;
    setSaving(true);
    setSaveErr("");
    try {
      const res = await fetch("/api/tools", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: editing.id }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) throw new Error(json.error || "Could not delete the tool.");
      const goneId = editing.id;
      setTools((list) => list.filter((t) => t.id !== goneId));
      closeEdit();
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Could not delete the tool.");
    } finally {
      setSaving(false);
    }
  }

  function closeEdit() {
    setEditing(null);
    setForm(null);
    setNewPhoto("");
    setIdScan(null);
    setIdScanMsg("");
  }

  async function onPickPhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setNewPhoto(await downscaleToDataUrl(file));
    } catch (err) {
      setSaveErr(err instanceof Error ? err.message : "Could not read the image.");
    }
  }

  // Photograph the tool's label and let the OCR endpoint read the serial number
  // into the field. Best-effort — the user reviews/edits before saving.
  async function onScanSerial(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !form) return;
    setSerialOcrBusy(true);
    setSerialOcrMsg("");
    try {
      const serial = await ocrSerialFromFile(file);
      if (serial) {
        setForm((f) => (f ? { ...f, serial } : f));
        setSerialOcrMsg(`Read “${serial}” — check it's right.`);
      } else {
        setSerialOcrMsg("Couldn't read a serial number — try again or type it in.");
      }
    } catch (err) {
      setSerialOcrMsg(err instanceof Error ? err.message : "OCR failed.");
    } finally {
      setSerialOcrBusy(false);
      if (serialFileRef.current) serialFileRef.current.value = "";
    }
  }

  async function save() {
    if (!form || !editing) return;
    const newId = form.id.trim();
    if (!newId) {
      setSaveErr("Give the tool an ID.");
      return;
    }
    const rename = newId !== editing.id;
    if (rename && tools.some((t) => t.id !== editing.id && t.id.toLowerCase() === newId.toLowerCase())) {
      setSaveErr(`A tool with ID "${newId}" already exists.`);
      return;
    }
    setSaving(true);
    setSaveErr("");
    try {
      // 1. Changed text/location fields only (keeps untouched cells' formatting).
      const changes: Record<string, string> = {};
      (["name", "type", "condition", "toolGroup", "serial", "accessories", "location"] as EditableKey[]).forEach(
        (k) => {
          if (form[k] !== editing[k]) changes[k] = form[k];
        },
      );
      // A new Tool ID (a new or replaced QR sticker) rides the same call.
      let latest: Tool | null = null;
      if (Object.keys(changes).length > 0 || rename) {
        const res = await fetch("/api/tools", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolId: editing.id,
            fields: changes,
            ...(rename ? { newToolId: newId } : {}),
          }),
        });
        const json = await res.json();
        if (!res.ok || json.ok === false) throw new Error(json.error || "Save failed.");
        latest = json.tool as Tool;
        // An Apps Script deploy older than the rename ignores newToolId.
        if (rename && latest?.id !== newId) {
          if (latest) mergeTool(latest, editing.id);
          throw new Error("The other fields saved, but the ID did not change. The back end needs a deploy.");
        }
      }
      // 2. New photo, if one was picked — under the id the row holds now.
      let listId = editing.id; // the id the list holds this tool under
      if (newPhoto) {
        if (latest) {
          mergeTool(latest, listId); // keep a rename if the photo fails
          listId = latest.id;
        }
        const res = await fetch("/api/tools", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            toolId: latest?.id ?? editing.id,
            imageBase64: newPhoto,
            mimeType: "image/jpeg",
          }),
        });
        const json = await res.json();
        if (!res.ok || json.ok === false) {
          if (latest) setEditing(latest); // the text save stuck — edit from it now
          throw new Error(json.error || "Photo upload failed.");
        }
        latest = json.tool as Tool;
      }
      if (latest) mergeTool(latest, listId);
      closeEdit();
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setSaving(false);
    }
  }

  // ---- Scan → relocate (known) or add (unknown) ------------------------------
  function resetScanState() {
    setScanTool(null);
    setScanProjectId("");
    setHere(null);
    setGeoMsg("");
    setRelocErr("");
    setRelocDone(null);
    setNewForm(null);
    setNewManual(false);
    setNewTrailerId("");
    setCreatePhoto("");
    setCreateErr("");
    setCreateDone(null);
    setCreateSerialMsg("");
    setIdScan(null);
    setIdScanMsg("");
  }

  function startScan() {
    setScanErr("");
    resetScanState();
    setScanning(true);
  }

  function closeScan() {
    setScanning(false);
    resetScanState();
  }

  // "Add tool" — the scan's new-tool form, without a sticker to read the id from.
  function startAdd() {
    setScanErr("");
    resetScanState();
    openNewTool(nextToolId(tools), true);
  }

  function openNewTool(id: string, manual: boolean) {
    setNewForm(blankTool(id));
    setNewManual(manual);
    createSerialShot.current = null;
    setCreatePhoto("");
    setCreateErr("");
    setCreateDone(null);
    setCreateSerialMsg("");
    setIdScan(null);
    setIdScanMsg("");
    setScanProjectId("");
    locate();
  }

  // Ask for GPS to pre-select the nearest job site (used by every flow).
  function locate() {
    if (navigator.geolocation) {
      setGeoMsg("Finding your location…");
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const fix = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setHere(fix);
          pickNearest(fix);
        },
        () => setGeoMsg("Location unavailable — pick the job site below."),
        { enableHighAccuracy: true, timeout: 10000, maximumAge: 60000 },
      );
    } else {
      setGeoMsg("This device can't share location — pick the job site below.");
    }
  }

  function pickNearest(fix: { lat: number; lng: number }) {
    // Sites tied for nearest (the shop's address hosts Shop, Office and
    // Electrical at one coordinate) default to the Shop.
    const chosen = nearestSite(projects, fix);
    if (!chosen) {
      setGeoMsg("Got your location, but no job site has coordinates — pick one below.");
      return;
    }
    setScanProjectId(chosen.site.id);
    setGeoMsg(`Nearest job site: ${chosen.site.label} (${chosen.km.toFixed(1)} km away).`);
  }

  function onScan(text: string) {
    setScanning(false);
    const id = toolIdFromQr(text);
    if (!id) {
      setScanErr("That QR code didn't contain a tool id — try again.");
      return;
    }
    setScanErr("");
    const found = tools.find((t) => t.id.toLowerCase() === id.toLowerCase());
    if (found) {
      // Known tool → relocate it.
      setScanTool(found);
      setScanProjectId(found.location || "");
      locate();
    } else {
      // Unknown sticker → the tool camera: photos now, Claude fills the details in.
      setBatchDone("");
      setBatchStart(id);
    }
  }

  async function saveRelocation() {
    if (!scanTool || !scanProjectId) return;
    setRelocating(true);
    setRelocErr("");
    try {
      // Scans go through /api/tool-tracker so the move is attributed to the
      // signed-in user (Lastscan / LastScanEmail) — unlike a plain edit-modal save.
      const res = await fetch("/api/tool-tracker", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId: scanTool.id, projectId: scanProjectId }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) {
        setRelocErr(json.error || "Save failed.");
        return;
      }
      const updated = (json.tool as Tool) ?? null;
      if (updated) mergeTool(updated);
      setRelocDone({
        tool: updated ?? scanTool,
        locationLabel: json.locationLabel ?? updated?.locationLabel ?? "",
      });
    } catch (e) {
      setRelocErr(e instanceof Error ? e.message : "Save failed.");
    } finally {
      setRelocating(false);
    }
  }

  // ---- New tool creation -----------------------------------------------------
  async function onPickCreatePhoto(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setCreatePhoto(await downscaleToDataUrl(file));
    } catch (err) {
      setCreateErr(err instanceof Error ? err.message : "Could not read the image.");
    }
  }

  async function onScanCreateSerial(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !newForm) return;
    downscaleToDataUrl(file)
      .then((u) => fetch(u))
      .then((r) => r.blob())
      .then((b) => (createSerialShot.current = b))
      .catch(() => undefined);
    setCreateSerialBusy(true);
    setCreateSerialMsg("");
    try {
      const serial = await ocrSerialFromFile(file);
      if (serial) {
        setNewForm((f) => (f ? { ...f, serial } : f));
        setCreateSerialMsg(`Read “${serial}” — check it's right.`);
      } else {
        setCreateSerialMsg("Couldn't read a serial number — try again or type it in.");
      }
    } catch (err) {
      setCreateSerialMsg(err instanceof Error ? err.message : "OCR failed.");
    } finally {
      setCreateSerialBusy(false);
      if (createSerialRef.current) createSerialRef.current.value = "";
    }
  }

  async function saveNewTool() {
    if (!newForm) return;
    const toolId = newForm.id.trim();
    if (!toolId) {
      setCreateErr("Give the tool an ID.");
      return;
    }
    if (tools.some((t) => t.id.toLowerCase() === toolId.toLowerCase())) {
      setCreateErr(`A tool with ID "${toolId}" already exists.`);
      return;
    }
    if (!newForm.name.trim() && !createPhoto) {
      setCreateErr("Give the tool a name, or add a photo so Claude can name it.");
      return;
    }
    setCreating(true);
    setCreateErr("");
    try {
      // 1. Create the row (text fields + location). The scan audit is stamped
      //    server-side, so a hand-added tool records who registered it.
      const fields = {
        name: newForm.name,
        type: newForm.type,
        condition: newForm.condition,
        toolGroup: newForm.toolGroup,
        serial: newForm.serial,
        accessories: newForm.accessories,
        location: scanProjectId,
      };
      const res = await fetch("/api/tools", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ toolId, fields }),
      });
      const json = await res.json();
      if (!res.ok || json.ok === false) throw new Error(json.error || "Could not add the tool.");
      let created = json.tool as Tool;
      // The row exists now — add it to the list before the (optional) photo step
      // so a photo failure can't lose the newly-created tool.
      setTools((list) => [...list, created]);

      // 2. Photo, if one was added. Non-fatal — the tool is already saved.
      let warn: string | undefined;
      if (createPhoto) {
        try {
          const pres = await fetch("/api/tools", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              toolId,
              imageBase64: createPhoto,
              mimeType: "image/jpeg",
            }),
          });
          const pjson = await pres.json();
          if (!pres.ok || pjson.ok === false) throw new Error(pjson.error || "photo failed");
          created = pjson.tool as Tool;
          mergeTool(created);
        } catch {
          warn = "Tool added, but the photo didn't upload — add it later from Edit.";
        }
      }
      // 3. Trailer, if one was picked. Non-fatal — the tool is already saved.
      if (newTrailerId) {
        try {
          const r = await putTrailer(toolId, newTrailerId);
          setLoads((l) => ({ ...l, [toolId]: newTrailerId }));
          const trailer = tools.find((t) => t.id === newTrailerId);
          if (r.moved && trailer) {
            created = { ...created, location: trailer.location, locationLabel: trailer.locationLabel };
            mergeTool(created);
          }
        } catch {
          warn = (warn ? warn + " " : "") + "Tool added, but it did not go in the trailer — set it from Edit.";
        }
      }
      // 4. Anything left blank goes to Claude, who fills only those fields.
      const fill = blankFields(newForm);
      if (fill.length) {
        try {
          const itemId = newId();
          await enqueue({ kind: "item", id: itemId, toolId, idSource: "form", mode: "update" });
          const shot = createSerialShot.current;
          if (shot) await enqueue({ kind: "photo", itemId, id: newId(), role: "serial", blob: shot });
          await enqueue({ kind: "done", id: itemId });
          setBatchKey((k) => k + 1);
        } catch {
          warn = (warn ? warn + " " : "") + "Claude was not asked to fill in the blanks. Use Ask Claude in Edit.";
        }
      }
      setCreateDone({ tool: created, warn, fill: fill.map((k) => FIELD_WORDS[k]) });
    } catch (e) {
      setCreateErr(e instanceof Error ? e.message : "Could not add the tool.");
    } finally {
      setCreating(false);
    }
  }

  return (
    <>
      <ListDetailTemplate
        tabs={<ToolsTabs current="tools" />}
        title={toolsTitle("tools")}
        action={
          <>
            <Button variant="secondary" size="sm" onClick={startAdd} disabled={loading || !!loadErr}>
              Add tool
            </Button>
            <Button variant="primary" size="sm" onClick={startScan} disabled={loading || !!loadErr}>
              Scan tool
            </Button>
          </>
        }
        loading={loading}
        error={loadErr || undefined}
        notices={
          <>
      {batchStart && (
        <BatchAdd
          knownIds={knownIds}
          sites={projects}
          startId={batchStart}
          onClose={(n) => {
            setBatchStart("");
            setBatchKey((k) => k + 1);
            if (n) setBatchDone(`${n} tool${n === 1 ? "" : "s"} captured.${crew ? "" : " Claude fills in the details later."}`);
          }}
        />
      )}
      {batchDone && (
        <Banner tone="success" className="mb-4">
          {batchDone}
        </Banner>
      )}
      {!crew && <BatchCard reloadKey={batchKey} names={toolNames} />}

      {scanErr && (
        <Banner tone="warning" className="mb-4">
          {scanErr}
        </Banner>
      )}
          </>
        }
        toolbar={
          // A phone: the search on a line of its own, full width, so its hint
          // is not cut off; the two filters side by side under it. From `pad`
          // the one wrapping row it always was.
          <div className="grid grid-cols-2 gap-2 pad:flex pad:flex-wrap pad:items-center">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, id, type, serial, location…"
          className={inputCls + " col-span-2 min-w-0 pad:min-w-[12rem] pad:flex-1 xl:py-1.5"}
        />
        <Select
          value={conditionFilter}
          onChange={(e) => setConditionFilter(e.target.value)}
          className="min-w-0 pad:!w-auto pad:max-w-[14rem] xl:py-1.5"
        >
          <option value="All">All conditions</option>
          {conditions.map((c) => (
            <option key={c} value={c}>
              {c}
            </option>
          ))}
        </Select>
        <Select
          value={jobFilter}
          onChange={(e) => setJobFilter(e.target.value)}
          className="min-w-0 pad:!w-auto pad:max-w-[14rem] xl:py-1.5"
        >
          <option value="All">All job sites</option>
          {jobOptions.hasUnassigned && <option value="__none__">Unassigned</option>}
          {jobOptions.opts.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </Select>
          </div>
        }
        onClose={closeEdit}
        backLabel="Back to the tools"
        cols="lg:grid-cols-[400px_minmax(0,1fr)]"
        detailEmptyBare
        detailEmpty={
          !loading && !loadErr ? (
        <aside className="sticky-below-header hidden h-[calc(100dvh-var(--appheader-h)-var(--tabbar-h)-1.5rem)] flex-col lg:sticky lg:flex [&_figure]:min-h-0 [&_figure]:flex-1 [&_svg]:min-h-0 [&_svg]:flex-1">
          <LopezMap
            jobs={mapSites.sites}
            selectedId={jobFilter}
            onSelect={(id) => setJobFilter((cur) => (cur === id ? "All" : id))}
            legend={false}
            pad={6}
            color="var(--viz-1)"
            label="Map of Lopez Island with tool locations"
          />
          {mapSites.unassigned > 0 && (
            <p className="mt-1 text-xs text-neutral-500">
              {mapSites.unassigned} unassigned {mapSites.unassigned === 1 ? "tool" : "tools"}
            </p>
          )}
        </aside>
          ) : null
        }
        detail={
          editing && form ? (
            <EditToolCard
              editing={editing}
              form={form}
              setForm={setForm}
              crew={crew}
              canDelete={canDelete}
              idScan={idScan}
              setIdScan={setIdScan}
              idScanMsg={idScanMsg}
              setIdScanMsg={setIdScanMsg}
              onIdScanned={onIdScanned}
              newPhoto={newPhoto}
              onPickPhoto={onPickPhoto}
              serialFileRef={serialFileRef}
              onScanSerial={onScanSerial}
              serialOcrBusy={serialOcrBusy}
              serialOcrMsg={serialOcrMsg}
              conditionOpts={conditionOpts}
              toolGroupOpts={toolGroupOpts}
              tools={tools}
              setTools={setTools}
              projects={projects}
              saveErr={saveErr}
              loads={loads}
              setLoads={setLoads}
              setEditing={setEditing}
              deleteTool={deleteTool}
              saving={saving}
              askBusy={askBusy}
              askClaude={askClaude}
              closeEdit={closeEdit}
              save={save}
            />
          ) : null
        }
      >
      {!loading && !loadErr && (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-neutral-500">
            <span>
              {view.length} of {tools.length} tools
              {refreshing && " · refreshing…"}
            </span>
            {picking ? (
              <>
                <button type="button" className="font-semibold text-accent" onClick={() => setPicked(new Set(view.map((t) => t.id)))}>
                  Select all shown
                </button>
                <button
                  type="button"
                  className="font-semibold"
                  onClick={() => {
                    setPicking(false);
                    setPicked(new Set());
                  }}
                >
                  Cancel
                </button>
              </>
            ) : crew ? null : (
              <button type="button" className="font-semibold text-accent" onClick={() => setPicking(true)}>
                Ask Claude to update…
              </button>
            )}
          </div>
          {picking && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-control border border-line px-3 py-2 text-sm">
              <span className="flex-1">
                Pick tools whose details need filling in. Claude reads their photos and fills the blanks.
              </span>
              <Button size="sm" disabled={askBusy || !picked.size} onClick={() => askClaude(Array.from(picked))}>
                {askBusy ? "Queuing…" : `Ask Claude (${picked.size})`}
              </Button>
            </div>
          )}
          {askMsg && (
            <Banner tone={askMsg.tone} className="mb-3">
              {askMsg.text}
            </Banner>
          )}

          {groups.length === 0 && (
            <div className="rounded-card border border-dashed border-neutral-300 px-6 py-8 text-center text-sm text-neutral-500 dark:border-neutral-700">
              No matching tools.
            </div>
          )}

          <div className="space-y-5">
            {groups.map((g) => (
              <section key={g.type}>
                <h2 className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold text-neutral-700 dark:text-neutral-300">
                  {g.type}
                  <span className="text-xs font-normal text-neutral-400">{g.list.length}</span>
                </h2>
                <div className="overflow-hidden rounded-card border border-line bg-white dark:bg-ink-raised">
                  {g.list.map((t, i) => (
                    <div
                      key={t.id}
                      onClick={
                        picking
                          ? () =>
                              setPicked((p) => {
                                const next = new Set(p);
                                if (next.has(t.id)) next.delete(t.id);
                                else next.add(t.id);
                                return next;
                              })
                          : () => openEdit(t)
                      }
                      role="button"
                      tabIndex={0}
                      aria-label={picking ? undefined : `Open ${t.name || t.id}`}
                      onKeyDown={(e) => {
                        if (picking || (e.key !== "Enter" && e.key !== " ")) return;
                        e.preventDefault();
                        openEdit(t);
                      }}
                      className={
                        "flex min-h-[3.5rem] cursor-pointer items-center gap-3 px-3 py-2.5 transition hover:bg-neutral-50 active:bg-neutral-100 dark:hover:bg-white/5 dark:active:bg-white/10 " +
                        (i > 0 ? "border-t border-line-soft/70 " : "") +
                        (editing?.id === t.id ? "bg-neutral-100 dark:bg-white/10" : "")
                      }
                    >
                      {picking && (
                        <Checkbox
                          aria-label={`Pick ${t.name || t.id}`}
                          checked={picked.has(t.id)}
                          readOnly
                          className="pointer-events-none"
                        />
                      )}
                      <ToolPhoto
                        url={t.photoUrl}
                        width={128}
                        className="h-11 w-11 shrink-0 rounded-control"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium">{t.name || t.id}</div>
                        <div className="truncate text-xs text-neutral-500">
                          {loads[t.id] && `In ${tools.find((x) => x.id === loads[t.id])?.name || loads[t.id]} · `}
                          {t.locationLabel || "Unassigned"}
                        </div>
                      </div>
                      {/* "Good" is the ordinary state, so it gets no pill (look rule 2). */}
                      {t.condition && !/^good$/i.test(t.condition) && (
                        <span
                          className={`hidden rounded-pill px-2 py-0.5 text-[11px] font-semibold sm:inline ${conditionClass(
                            t.condition,
                          )}`}
                        >
                          {t.condition}
                        </span>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        </>
      )}
      </ListDetailTemplate>

      {/* Scan camera overlay */}
      {scanning && (
        <Dialog onClose={() => setScanning(false)} title="Scan a tool">
          <div className="space-y-3">
            <QrScanner
              onDetect={onScan}
              onError={(m) => {
                setScanErr(m);
                setScanning(false);
              }}
            />
            <Button variant="secondary" className="w-full" onClick={() => setScanning(false)}>
              Cancel
            </Button>
          </div>
        </Dialog>
      )}

      {/* Relocate confirm / success overlay (after a scan) */}
      {scanTool && (
        <RelocateDialog
          scanTool={scanTool}
          closeScan={closeScan}
          relocating={relocating}
          relocDone={relocDone}
          startScan={startScan}
          scanProjectId={scanProjectId}
          setScanProjectId={setScanProjectId}
          orderedProjects={orderedProjects}
          geoMsg={geoMsg}
          relocErr={relocErr}
          saveRelocation={saveRelocation}
          openEdit={openEdit}
        />
      )}

      {/* New-tool overlay (scanned an unknown sticker, or "Add tool") */}
      {newForm && (
        <NewToolDialog
          newForm={newForm}
          setNewForm={setNewForm}
          closeScan={closeScan}
          creating={creating}
          createDone={createDone}
          newManual={newManual}
          startAdd={startAdd}
          startScan={startScan}
          idScan={idScan}
          setIdScan={setIdScan}
          idScanMsg={idScanMsg}
          setIdScanMsg={setIdScanMsg}
          onIdScanned={onIdScanned}
          createPhoto={createPhoto}
          onPickCreatePhoto={onPickCreatePhoto}
          createSerialRef={createSerialRef}
          onScanCreateSerial={onScanCreateSerial}
          createSerialBusy={createSerialBusy}
          createSerialMsg={createSerialMsg}
          conditionOpts={conditionOpts}
          toolGroupOpts={toolGroupOpts}
          tools={tools}
          scanProjectId={scanProjectId}
          setScanProjectId={setScanProjectId}
          orderedProjects={orderedProjects}
          geoMsg={geoMsg}
          newTrailerId={newTrailerId}
          setNewTrailerId={setNewTrailerId}
          createErr={createErr}
          saveNewTool={saveNewTool}
        />
      )}

    </>
  );
}
