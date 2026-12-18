"use client";

import { Banner, Button, Card, Label, SectionHeading, inputCls, Select } from "@/components/ui";
import { typeAfterGroupChange, typesForGroup } from "@/lib/toolTypes";
import { ToolLinks } from "./ToolLinks";
import { OptionSelect, PhotoPicker, TEXT_FIELDS, ToolIdField, ToolPhoto, type Project, type Tool } from "./toolsShared";

// The Edit panel beside the tool list: every field, the photo, trailer links and
// the Save / Delete / Ask Claude buttons. State lives in ToolsClient.
export function EditToolCard({
  editing,
  form,
  setForm,
  crew,
  canDelete,
  idScan,
  setIdScan,
  idScanMsg,
  setIdScanMsg,
  onIdScanned,
  newPhoto,
  onPickPhoto,
  serialFileRef,
  onScanSerial,
  serialOcrBusy,
  serialOcrMsg,
  conditionOpts,
  toolGroupOpts,
  tools,
  setTools,
  projects,
  saveErr,
  loads,
  setLoads,
  setEditing,
  deleteTool,
  saving,
  askBusy,
  askClaude,
  closeEdit,
  save,
}: {
  editing: Tool;
  form: Tool;
  setForm: React.Dispatch<React.SetStateAction<Tool | null>>;
  crew: boolean;
  canDelete: boolean;
  idScan: "new" | "edit" | null;
  setIdScan: React.Dispatch<React.SetStateAction<"new" | "edit" | null>>;
  idScanMsg: string;
  setIdScanMsg: React.Dispatch<React.SetStateAction<string>>;
  onIdScanned: (text: string) => void;
  newPhoto: string;
  onPickPhoto: (e: React.ChangeEvent<HTMLInputElement>) => void;
  serialFileRef: React.RefObject<HTMLInputElement | null>;
  onScanSerial: (e: React.ChangeEvent<HTMLInputElement>) => void;
  serialOcrBusy: boolean;
  serialOcrMsg: string;
  conditionOpts: string[];
  toolGroupOpts: string[];
  tools: Tool[];
  setTools: React.Dispatch<React.SetStateAction<Tool[]>>;
  projects: Project[];
  saveErr: string;
  loads: Record<string, string>;
  setLoads: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setEditing: React.Dispatch<React.SetStateAction<Tool | null>>;
  deleteTool: () => void;
  saving: boolean;
  askBusy: boolean;
  askClaude: (toolIds: string[]) => Promise<void>;
  closeEdit: () => void;
  save: () => void;
}) {
  return (
            <Card className="space-y-4">
              <SectionHeading>{editing.name || editing.id}</SectionHeading>
              <p className="-mt-2 text-xs text-neutral-500">ID: {editing.id}</p>

            {/* Changing a tool's ID is office + admin; the server refuses it for field and lead. */}
            {!crew && (
              <div className="mb-4">
                <ToolIdField
                  id="edit-tool-id"
                  value={form.id}
                  onChange={(v) => setForm({ ...form, id: v })}
                  scanning={idScan === "edit"}
                  onScanStart={() => {
                    setIdScanMsg("");
                    setIdScan("edit");
                  }}
                  onScanCancel={() => setIdScan(null)}
                  onDetect={onIdScanned}
                  onScanError={(m) => {
                    setIdScan(null);
                    setIdScanMsg(m);
                  }}
                  msg={idScanMsg}
                />
                {form.id.trim() && form.id.trim() !== editing.id && (
                  <p className="mt-1 text-xs text-warn">
                    Saving changes this tool&apos;s ID to “{form.id.trim()}”. The old sticker ({editing.id})
                    stops finding it.
                  </p>
                )}
              </div>
            )}

            {/* Photo */}
            <div className="mb-4 flex items-center gap-3">
              <ToolPhoto
                url={newPhoto || form.photoUrl}
                width={240}
                className="h-20 w-20 shrink-0 rounded-control border border-line"
              />
              <div>
                <PhotoPicker hasPhoto={!!newPhoto} onPick={onPickPhoto} />
                {newPhoto && (
                  <p className="mt-1 text-xs text-neutral-500">New photo ready — saves on “Save”.</p>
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
                        value={form.serial}
                        onChange={(ev) => setForm({ ...form, serial: ev.target.value })}
                        className={inputCls + " flex-1"}
                      />
                      <input
                        ref={serialFileRef}
                        type="file"
                        accept="image/*"
                        capture="environment"
                        onChange={onScanSerial}
                        className="hidden"
                      />
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => serialFileRef.current?.click()}
                        disabled={serialOcrBusy}
                        title="Scan the serial number with the camera"
                      >
                        {serialOcrBusy ? "Reading…" : "Scan"}
                      </Button>
                    </div>
                    {serialOcrMsg && <p className="mt-1 text-xs text-neutral-500">{serialOcrMsg}</p>}
                  </div>
                ) : f.key === "condition" || f.key === "toolGroup" || f.key === "type" ? (
                  <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                    <Label>{f.label}</Label>
                    <OptionSelect
                      value={form[f.key]}
                      options={
                        f.key === "condition" ? conditionOpts : f.key === "type" ? typesForGroup(tools, form.toolGroup) : toolGroupOpts
                      }
                      onChange={(v) =>
                        setForm(
                          f.key === "toolGroup"
                            ? { ...form, toolGroup: v, type: typeAfterGroupChange(tools, v, form.type) }
                            : { ...form, [f.key]: v },
                        )
                      }
                    />
                  </div>
                ) : (
                  <div key={f.key} className={f.wide ? "sm:col-span-2" : ""}>
                    <Label>{f.label}</Label>
                    <input
                      value={form[f.key]}
                      onChange={(ev) => setForm({ ...form, [f.key]: ev.target.value })}
                      className={inputCls}
                    />
                  </div>
                ),
              )}
              <div className="sm:col-span-2">
                <Label>Location (job site)</Label>
                <Select
                  value={form.location}
                  onChange={(ev) => setForm({ ...form, location: ev.target.value })}
                >
                  <option value="">— Unassigned —</option>
                  {/* Keep the current value selectable even if not in the project list. */}
                  {form.location && !projects.some((p) => p.id === form.location) && (
                    <option value={form.location}>{editing.locationLabel || form.location}</option>
                  )}
                  {projects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
                </Select>
              </div>
            </div>

            {saveErr && (
              <Banner tone="error" className="mt-3">
                {saveErr}
              </Banner>
            )}

            <ToolLinks
              tool={editing}
              tools={tools}
              loads={loads}
              onLoadsChange={setLoads}
              onMoved={(id, location, locationLabel) => {
                setTools((all) => all.map((t) => (t.id === id ? { ...t, location, locationLabel } : t)));
                if (id === editing.id) {
                  setEditing({ ...editing, location, locationLabel });
                  setForm({ ...form, location });
                }
              }}
            />
              <div className="flex flex-wrap items-center gap-2 pt-1">
            
              {canDelete && (
                <Button variant="danger" className="mr-auto" onClick={deleteTool} disabled={saving}>
                  Delete
                </Button>
              )}
              {!crew && (
                <Button
                  variant="secondary"
                  disabled={saving || askBusy}
                  title="Claude reads this tool's photo and fills in what is missing"
                  onClick={() => {
                    const id = editing.id;
                    closeEdit();
                    void askClaude([id]);
                  }}
                >
                  Ask Claude
                </Button>
              )}
              <Button variant="secondary" onClick={closeEdit} disabled={saving}>
                Cancel
              </Button>
              <Button onClick={save} disabled={saving}>
                {saving ? "Saving…" : "Save"}
              </Button>
              </div>
            </Card>
  );
}
