"use client";

import { Banner, Button, Dialog, Label, inputCls, Select } from "@/components/ui";
import { typeAfterGroupChange, typesForGroup } from "@/lib/toolTypes";
import { isTrailerType } from "@/lib/toolSchedule";
import { OptionSelect, PhotoPicker, TEXT_FIELDS, ToolIdField, ToolPhoto, type Project, type Tool } from "./toolsShared";

// After a scan of a known sticker: pick the job site the tool is at now.
export function RelocateDialog({
  scanTool,
  closeScan,
  relocating,
  relocDone,
  startScan,
  scanProjectId,
  setScanProjectId,
  orderedProjects,
  geoMsg,
  relocErr,
  saveRelocation,
  openEdit,
}: {
  scanTool: Tool;
  closeScan: () => void;
  relocating: boolean;
  relocDone: { tool: Tool; locationLabel: string } | null;
  startScan: () => void;
  scanProjectId: string;
  setScanProjectId: React.Dispatch<React.SetStateAction<string>>;
  orderedProjects: Project[];
  geoMsg: string;
  relocErr: string;
  saveRelocation: () => void;
  openEdit: (t: Tool) => void;
}) {
  return (
        <Dialog onClose={closeScan} busy={relocating} label={relocDone ? "Location updated" : "Set tool location"}>
            {relocDone ? (
              <>
                <div className="text-lg font-semibold text-ok">
                  Updated ✓
                </div>
                <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                  <span className="font-medium">{relocDone.tool.name || relocDone.tool.id}</span> →{" "}
                  {relocDone.locationLabel || "—"}
                </p>
                <div className="mt-4 flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={closeScan}>
                    Done
                  </Button>
                  <Button variant="primary" className="flex-1" onClick={startScan}>
                    Scan another
                  </Button>
                </div>
              </>
            ) : (
              <>
                <div className="mb-3 flex items-center gap-3">
                  <ToolPhoto
                    url={scanTool.photoUrl}
                    width={160}
                    className="h-14 w-14 shrink-0 rounded-control"
                  />
                  <div className="min-w-0">
                    <div className="truncate text-base font-semibold">
                      {scanTool.name || scanTool.id}
                    </div>
                    <div className="text-sm text-neutral-500">
                      {scanTool.type}
                      {scanTool.id ? ` · ${scanTool.id}` : ""}
                    </div>
                    <div className="mt-0.5 text-sm text-neutral-500">
                      Currently: {scanTool.locationLabel || "—"}
                    </div>
                  </div>
                </div>

                <Label htmlFor="reloc-job">Set location to</Label>
                <Select
                  id="reloc-job"
                  value={scanProjectId}
                  onChange={(ev) => setScanProjectId(ev.target.value)}
                >
                  <option value="">Select a job site…</option>
                  {/* Keep the current value selectable even if it isn't in the project list. */}
                  {scanProjectId && !orderedProjects.some((p) => p.id === scanProjectId) && (
                    <option value={scanProjectId}>{scanTool.locationLabel || scanProjectId}</option>
                  )}
                  {orderedProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </Select>
                {geoMsg && <p className="mt-1.5 text-xs text-neutral-500">{geoMsg}</p>}

                {relocErr && (
                  <Banner tone="error" className="mt-3">
                    {relocErr}
                  </Banner>
                )}

                <div className="mt-4 flex gap-2">
                  <Button
                    variant="primary"
                    className="flex-1"
                    disabled={!scanProjectId || relocating}
                    onClick={saveRelocation}
                  >
                    {relocating ? "Saving…" : "Update location"}
                  </Button>
                  <Button variant="secondary" onClick={closeScan} disabled={relocating}>
                    Cancel
                  </Button>
                </div>

                <button
                  onClick={() => {
                    const t = scanTool;
                    closeScan();
                    openEdit(t);
                  }}
                  disabled={relocating}
                  className="mt-3 w-full text-center text-xs font-semibold text-neutral-500 underline-offset-2 transition hover:text-accent hover:underline disabled:opacity-50"
                >
                  Edit full details instead
                </button>
              </>
            )}
        </Dialog>
  );
}

// The New tool form: a scanned sticker that isn't in the inventory, or "Add tool".
export function NewToolDialog({
  newForm,
  setNewForm,
  closeScan,
  creating,
  createDone,
  newManual,
  startAdd,
  startScan,
  idScan,
  setIdScan,
  idScanMsg,
  setIdScanMsg,
  onIdScanned,
  createPhoto,
  onPickCreatePhoto,
  createSerialRef,
  onScanCreateSerial,
  createSerialBusy,
  createSerialMsg,
  conditionOpts,
  toolGroupOpts,
  tools,
  scanProjectId,
  setScanProjectId,
  orderedProjects,
  geoMsg,
  newTrailerId,
  setNewTrailerId,
  createErr,
  saveNewTool,
}: {
  newForm: Tool;
  setNewForm: React.Dispatch<React.SetStateAction<Tool | null>>;
  closeScan: () => void;
  creating: boolean;
  createDone: { tool: Tool; warn?: string; fill?: string[] } | null;
  newManual: boolean;
  startAdd: () => void;
  startScan: () => void;
  idScan: "new" | "edit" | null;
  setIdScan: React.Dispatch<React.SetStateAction<"new" | "edit" | null>>;
  idScanMsg: string;
  setIdScanMsg: React.Dispatch<React.SetStateAction<string>>;
  onIdScanned: (text: string) => void;
  createPhoto: string;
  onPickCreatePhoto: (e: React.ChangeEvent<HTMLInputElement>) => void;
  createSerialRef: React.RefObject<HTMLInputElement | null>;
  onScanCreateSerial: (e: React.ChangeEvent<HTMLInputElement>) => void;
  createSerialBusy: boolean;
  createSerialMsg: string;
  conditionOpts: string[];
  toolGroupOpts: string[];
  tools: Tool[];
  scanProjectId: string;
  setScanProjectId: React.Dispatch<React.SetStateAction<string>>;
  orderedProjects: Project[];
  geoMsg: string;
  newTrailerId: string;
  setNewTrailerId: React.Dispatch<React.SetStateAction<string>>;
  createErr: string;
  saveNewTool: () => void;
}) {
  return (
        <Dialog onClose={closeScan} busy={creating} label={createDone ? "Tool added" : "New tool"}>
            {createDone ? (
              <>
                <div className="text-lg font-semibold text-ok">
                  Tool added ✓
                </div>
                <p className="mt-1 text-sm text-neutral-600 dark:text-neutral-400">
                  <span className="font-medium">
                    {createDone.tool.name || createDone.tool.id}
                  </span>
                  {createDone.tool.locationLabel ? <> → {createDone.tool.locationLabel}</> : null}
                </p>
                {!!createDone.fill?.length && (
                  <p className="mt-2 text-sm text-neutral-600 dark:text-neutral-400">
                    Claude will fill in what was left blank: {createDone.fill.join(", ").toLowerCase()}.
                  </p>
                )}
                {createDone.warn && (
                  <Banner tone="warning" className="mt-3">
                    {createDone.warn}
                  </Banner>
                )}
                <div className="mt-4 flex gap-2">
                  <Button variant="secondary" className="flex-1" onClick={closeScan}>
                    Done
                  </Button>
                  <Button
                    variant="primary"
                    className="flex-1"
                    onClick={newManual ? startAdd : startScan}
                  >
                    {newManual ? "Add another" : "Scan another"}
                  </Button>
                </div>
              </>
            ) : (
              <>
                <h2 className="mb-1 text-lg font-bold">New tool</h2>
                <p className="mb-3 text-xs text-neutral-500">
                  {newManual
                    ? "Add a photo and whatever you know. Claude fills in anything you leave blank. Tap Scan QR to read the ID off its sticker, or keep the next free number."
                    : "This sticker isn't in the inventory yet — add its details to register it."}
                </p>

                <div className="mb-3">
                  <ToolIdField
                    id="new-tool-id"
                    value={newForm.id}
                    onChange={(v) => setNewForm({ ...newForm, id: v })}
                    scanning={idScan === "new"}
                    onScanStart={() => {
                      setIdScanMsg("");
                      setIdScan("new");
                    }}
                    onScanCancel={() => setIdScan(null)}
                    onDetect={onIdScanned}
                    onScanError={(m) => {
                      setIdScan(null);
                      setIdScanMsg(m);
                    }}
                    msg={idScanMsg}
                  />
                </div>

                {/* Photo */}
                <div className="mb-4 flex items-center gap-3">
                  <ToolPhoto
                    url={createPhoto}
                    width={240}
                    className="h-20 w-20 shrink-0 rounded-control border border-line"
                  />
                  <div>
                    <PhotoPicker hasPhoto={!!createPhoto} onPick={onPickCreatePhoto} />
                    {createPhoto && (
                      <p className="mt-1 text-xs text-neutral-500">
                        Photo ready — saves on “Add tool”.
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {TEXT_FIELDS.map((f) =>
                    f.key === "serial" ? (
                      <div key={f.key}>
                        <Label>{f.label}</Label>
                        <div className="flex gap-2">
                          <input
                            value={newForm.serial}
                            onChange={(ev) => setNewForm({ ...newForm, serial: ev.target.value })}
                            className={inputCls + " flex-1"}
                          />
                          <input
                            ref={createSerialRef}
                            type="file"
                            accept="image/*"
                            capture="environment"
                            onChange={onScanCreateSerial}
                            className="hidden"
                          />
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => createSerialRef.current?.click()}
                            disabled={createSerialBusy}
                            title="Scan the serial number with the camera"
                          >
                            {createSerialBusy ? "Reading…" : "Scan"}
                          </Button>
                        </div>
                        {createSerialMsg && (
                          <p className="mt-1 text-xs text-neutral-500">{createSerialMsg}</p>
                        )}
                      </div>
                    ) : f.key === "condition" || f.key === "toolGroup" || f.key === "type" ? (
                      <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                        <Label>{f.label}</Label>
                        <OptionSelect
                          value={newForm[f.key]}
                          options={
                            f.key === "condition"
                              ? conditionOpts
                              : f.key === "type"
                                ? typesForGroup(tools, newForm.toolGroup)
                                : toolGroupOpts
                          }
                          onChange={(v) =>
                            setNewForm(
                              f.key === "toolGroup"
                                ? { ...newForm, toolGroup: v, type: typeAfterGroupChange(tools, v, newForm.type) }
                                : { ...newForm, [f.key]: v },
                            )
                          }
                        />
                      </div>
                    ) : (
                      <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                        <Label>{f.label}</Label>
                        <input
                          value={newForm[f.key]}
                          onChange={(ev) => setNewForm({ ...newForm, [f.key]: ev.target.value })}
                          className={inputCls}
                        />
                      </div>
                    ),
                  )}
                  <div className="sm:col-span-2">
                    <Label>Location (job site)</Label>
                    <Select
                      value={scanProjectId}
                      onChange={(ev) => setScanProjectId(ev.target.value)}
                    >
                      <option value="">— Unassigned —</option>
                      {orderedProjects.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </Select>
                    {geoMsg && <p className="mt-1.5 text-xs text-neutral-500">{geoMsg}</p>}
                  </div>
                  <div className="sm:col-span-2">
                    <Label>In Trailer?</Label>
                    <Select
                      aria-label="In Trailer?"
                      value={newTrailerId}
                      onChange={(ev) => setNewTrailerId(ev.target.value)}
                    >
                      <option value="">No</option>
                      {tools
                        .filter((t) => isTrailerType(t.type))
                        .map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name || t.id}
                            {t.locationLabel ? ` · ${t.locationLabel}` : ""}
                          </option>
                        ))}
                    </Select>
                    {newTrailerId && <p className="mt-1.5 text-xs text-neutral-500">It goes where the trailer goes, so the location above is replaced.</p>}
                  </div>
                </div>

                {createErr && (
                  <Banner tone="error" className="mt-3">
                    {createErr}
                  </Banner>
                )}

                <div className="mt-4 flex gap-2">
                  <Button
                    variant="secondary"
                    className="flex-1"
                    onClick={closeScan}
                    disabled={creating}
                  >
                    Cancel
                  </Button>
                  <Button
                    className="flex-1"
                    onClick={saveNewTool}
                    disabled={creating || (!newForm.name.trim() && !createPhoto) || !newForm.id.trim()}
                  >
                    {creating ? "Adding…" : "Add tool"}
                  </Button>
                </div>
              </>
            )}
        </Dialog>
  );
}
